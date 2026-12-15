import { flattenPath } from './core/svgPath'
import type { VectorShape, VectorSource } from './core/vector'

const SHAPES = 'path, rect, circle, ellipse, line, polyline, polygon'
/** Content of these is only drawn through a reference, if at all */
const NOT_DRAWN = 'defs, clipPath, mask, pattern, marker, symbol'
/** Flattening accuracy, as a share of the drawing's size */
const TOLERANCE = 1 / 6000
const PX_TO_MM = 25.4 / 96

/**
 * Reads an SVG with the help of the browser: it resolves CSS, inherited styles, units and
 * transforms. The file is shown invisibly in the page for that, without scripts.
 */
export function importSvg(text: string): VectorSource {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const root = doc.documentElement
  if (doc.querySelector('parsererror') || root.localName !== 'svg') {
    throw new Error('Die Datei ist kein gültiges SVG.')
  }
  sanitize(root)
  expandUses(root)

  // Without width/height the browser would show it at 300 × 150 px
  const viewBox = root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number)
  if (viewBox?.length === 4) {
    if (!root.hasAttribute('width')) root.setAttribute('width', String(viewBox[2]))
    if (!root.hasAttribute('height')) root.setAttribute('height', String(viewBox[3]))
  }

  const box = document.createElement('div')
  box.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;pointer-events:none'
  const svg = document.importNode(root, true) as unknown as SVGSVGElement
  box.append(svg)
  document.body.append(box)
  try {
    return read(svg)
  } finally {
    box.remove()
  }
}

function read(svg: SVGSVGElement): VectorSource {
  // getScreenCTM gives an SVGMatrix, which can not transform points everywhere
  const screen = svg.getScreenCTM()
  const toRoot = screen ? DOMMatrix.fromMatrix(screen).inverse() : null
  if (!toRoot) throw new Error('Das SVG lässt sich nicht darstellen.')
  const elements = [...svg.querySelectorAll<SVGGeometryElement>(SHAPES)].filter(
    (el) => !el.parentElement?.closest(NOT_DRAWN) && el.checkVisibility({ visibilityProperty: true }),
  )

  // Size of everything first, for the flattening accuracy
  const matrices = elements.map((el) => {
    const m = el.getScreenCTM()
    return toRoot.multiply(m ? DOMMatrix.fromMatrix(m) : new DOMMatrix())
  })
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  elements.forEach((el, i) => {
    const b = el.getBBox()
    for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) {
      const p = matrices[i].transformPoint({ x, y })
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
    }
  })
  const tolerance = Math.max(Math.hypot(maxX - minX, maxY - minY) * TOLERANCE, 1e-6)

  const shapes: VectorShape[] = []
  const skipped = new Set<string>()
  elements.forEach((el, i) => {
    const style = getComputedStyle(el)
    const stroke = paint(el, style.stroke, style.strokeOpacity)
    const fill = paint(el, style.fill, style.fillOpacity)
    if (stroke === null && fill === null) return
    const m = matrices[i]
    const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1
    let polylines
    try {
      polylines = flattenPath(pathData(el), tolerance / scale)
    } catch {
      skipped.add('fehlerhafte Pfade')
      return
    }
    const paths = polylines.map(({ points }) => {
      const out = new Array<number>(points.length)
      for (let k = 0; k < points.length; k += 2) {
        const p = m.transformPoint({ x: points[k], y: points[k + 1] })
        out[k] = p.x
        out[k + 1] = p.y
      }
      return out
    })
    if (paths.length) shapes.push({ paths, stroke, fill, evenOdd: style.fillRule === 'evenodd' })
  })

  if (svg.querySelector('text')) skipped.add('Text (vorher in Pfade umwandeln)')
  if (svg.querySelector('image')) skipped.add('eingebettete Bilder')
  // Shapes are in the user units of the root (its viewBox); the screen matrix gives their size in CSS px
  const unitPx = Math.sqrt(Math.abs(screen!.a * screen!.d - screen!.b * screen!.c)) || 1
  return { shapes, mmPerUnit: unitPx * PX_TO_MM, skipped: [...skipped] }
}

/** Path data for every basic shape, so one parser handles all of them */
function pathData(el: SVGGeometryElement): string {
  const n = (v: SVGAnimatedLength) => v.baseVal.value
  if (el instanceof SVGPathElement) return el.getAttribute('d') ?? ''
  if (el instanceof SVGRectElement) {
    const [x, y, w, h] = [n(el.x), n(el.y), n(el.width), n(el.height)]
    if (w <= 0 || h <= 0) return ''
    let rx = el.hasAttribute('rx') ? n(el.rx) : el.hasAttribute('ry') ? n(el.ry) : 0
    let ry = el.hasAttribute('ry') ? n(el.ry) : rx
    rx = Math.min(rx, w / 2)
    ry = Math.min(ry, h / 2)
    if (!rx || !ry) return `M${x},${y}H${x + w}V${y + h}H${x}Z`
    return `M${x + rx},${y}H${x + w - rx}A${rx},${ry} 0 0 1 ${x + w},${y + ry}V${y + h - ry}A${rx},${ry} 0 0 1 ${x + w - rx},${y + h}H${x + rx}A${rx},${ry} 0 0 1 ${x},${y + h - ry}V${y + ry}A${rx},${ry} 0 0 1 ${x + rx},${y}Z`
  }
  if (el instanceof SVGCircleElement || el instanceof SVGEllipseElement) {
    const cx = n(el.cx)
    const cy = n(el.cy)
    const rx = el instanceof SVGCircleElement ? n(el.r) : n(el.rx)
    const ry = el instanceof SVGCircleElement ? n(el.r) : n(el.ry)
    if (rx <= 0 || ry <= 0) return ''
    return `M${cx + rx},${cy}A${rx},${ry} 0 1 1 ${cx - rx},${cy}A${rx},${ry} 0 1 1 ${cx + rx},${cy}Z`
  }
  if (el instanceof SVGLineElement) return `M${n(el.x1)},${n(el.y1)}L${n(el.x2)},${n(el.y2)}`
  if (el instanceof SVGPolylineElement || el instanceof SVGPolygonElement) {
    const points = [...el.points].map((p) => `${p.x},${p.y}`)
    if (!points.length) return ''
    return `M${points.join('L')}${el instanceof SVGPolygonElement ? 'Z' : ''}`
  }
  return ''
}

const colorContext = document.createElement('canvas').getContext('2d')!

/** Computed stroke or fill as 0xRRGGBB, or null when nothing is painted */
function paint(el: Element, value: string, opacity: string): number | null {
  if (!value || value === 'none' || parseFloat(opacity) === 0) return null
  let color = value
  const ref = /^url\(["']?#([^"')]+)["']?\)/.exec(value)
  if (ref) {
    // Gradient or pattern: use its first color
    const target = el.ownerDocument.getElementById(ref[1])
    const stop = target?.querySelector('stop')
    color = stop ? getComputedStyle(stop).stopColor : '#000000'
  }
  colorContext.fillStyle = '#000000'
  colorContext.fillStyle = color
  const normalized = colorContext.fillStyle
  if (normalized.startsWith('#')) return parseInt(normalized.slice(1), 16)
  const parts = /rgba?\(\s*(\d+)\D+(\d+)\D+(\d+)(?:\D+([\d.]+))?/.exec(normalized)
  if (!parts) return 0
  if (parts[4] !== undefined && parseFloat(parts[4]) === 0) return null
  return (+parts[1] << 16) | (+parts[2] << 8) | +parts[3]
}

/** No scripts, event handlers or external content, before the SVG goes into the page */
function sanitize(root: Element) {
  root.querySelectorAll('script, foreignObject, iframe, object, embed, audio, video').forEach((el) => el.remove())
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) {
      const value = attr.value.trim().toLowerCase()
      if (attr.name.toLowerCase().startsWith('on') || value.startsWith('javascript:')) el.removeAttribute(attr.name)
      if (/(^|:)href$/.test(attr.name) && !value.startsWith('#') && el.localName !== 'a') el.removeAttribute(attr.name)
    }
  }
}

/** Replaces every <use> by a copy of what it shows, so its shapes can be found like all others */
function expandUses(root: Element) {
  const ns = 'http://www.w3.org/2000/svg'
  for (let round = 0; round < 8; round++) {
    const uses = [...root.querySelectorAll('use')]
    if (!uses.length) return
    for (const use of uses) {
      const href = use.getAttribute('href') ?? use.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? ''
      const target = href.startsWith('#') ? root.ownerDocument.getElementById(href.slice(1)) : null
      const group = root.ownerDocument.createElementNS(ns, 'g')
      for (const attr of [...use.attributes]) {
        if (!['x', 'y', 'width', 'height', 'href', 'xlink:href', 'transform', 'id'].includes(attr.name)) {
          group.setAttribute(attr.name, attr.value)
        }
      }
      const x = parseFloat(use.getAttribute('x') ?? '0') || 0
      const y = parseFloat(use.getAttribute('y') ?? '0') || 0
      group.setAttribute('transform', `${use.getAttribute('transform') ?? ''} translate(${x} ${y})`)
      if (target && !target.contains(use)) {
        const copy = target.cloneNode(true) as Element
        copy.removeAttribute('id')
        copy.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'))
        if (copy.localName === 'symbol') {
          const inner = root.ownerDocument.createElementNS(ns, 'g')
          inner.append(...copy.childNodes)
          group.append(inner)
        } else {
          group.append(copy)
        }
      }
      use.replaceWith(group)
    }
  }
}
