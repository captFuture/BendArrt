import { Drawing, luminance } from './drawing'

/** Vector artwork from an SVG or DXF file, in the file's own units, Y down. */
export interface VectorShape {
  /** Polylines x, y, x, y, ... */
  paths: number[][]
  /** 0xRRGGBB or null */
  stroke: number | null
  fill: number | null
  evenOdd: boolean
}

export interface VectorSource {
  shapes: VectorShape[]
  /** Size of one file unit in mm, for "Originalgröße" */
  mmPerUnit: number
  /** Things that are not drawn, for a message */
  skipped: string[]
}

export interface LayoutOptions {
  /** Area to fill, in mm, centered on 0/0 */
  width: number
  height: number
  /** Keep the size from the file instead of fitting it to the paper */
  originalSize: boolean
  /** Quarter turns clockwise */
  rotation: number
  /** Cover filled areas with hatching */
  fill: boolean
  hatchAngle: number
  penWidth: number
}

export interface Layout {
  drawing: Drawing
  /** Size of the artwork on paper, mm */
  width: number
  height: number
}

export function layoutVector(source: VectorSource, o: LayoutOptions): Layout {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const shape of source.shapes) {
    for (const path of shape.paths) {
      for (let i = 0; i < path.length; i += 2) {
        minX = Math.min(minX, path[i])
        maxX = Math.max(maxX, path[i])
        minY = Math.min(minY, path[i + 1])
        maxY = Math.max(maxY, path[i + 1])
      }
    }
  }
  const drawing = new Drawing()
  if (!(maxX >= minX)) return { drawing, width: 0, height: 0 }

  const turned = o.rotation % 2 === 1
  const w = Math.max(maxX - minX, 1e-9)
  const h = Math.max(maxY - minY, 1e-9)
  const scale = o.originalSize
    ? source.mmPerUnit
    : turned
      ? Math.min(o.width / h, o.height / w)
      : Math.min(o.width / w, o.height / h)
  const mx = (minX + maxX) / 2
  const my = (minY + maxY) / 2
  const cos = [1, 0, -1, 0][o.rotation % 4]
  const sin = [0, 1, 0, -1][o.rotation % 4]
  const map = (path: number[]) => {
    const out = new Array<number>(path.length)
    for (let i = 0; i < path.length; i += 2) {
      const x = (path[i] - mx) * scale
      const y = (path[i + 1] - my) * scale
      out[i] = x * cos - y * sin
      out[i + 1] = x * sin + y * cos
    }
    return out
  }

  for (const shape of source.shapes) {
    const paths = shape.paths.map(map)
    const outline = shape.stroke ?? shape.fill
    if (outline !== null) for (const path of paths) drawing.addPolyline(path, outline)
    if (o.fill && shape.fill !== null) hatch(drawing, paths, shape.fill, shape.evenOdd, o)
  }
  return { drawing, width: (turned ? h : w) * scale, height: (turned ? w : h) * scale }
}

// ---------------------------------------------------------------------------------------------
// Fill patterns (port of SvgFillPattern.pde): the brightness of the fill decides the pattern.
// Very light: nothing. Light: dots. Middle: hatching. Dark: cross-hatching. Darker = denser.

const WHITE = 235
const DOTS = 160
const HATCH = 85

function hatch(drawing: Drawing, polygons: number[][], color: number, evenOdd: boolean, o: LayoutOptions) {
  const b = luminance(color)
  if (b >= WHITE) return
  // Lines touch each other for black and are four pen widths apart near white
  const spacing = o.penWidth * (1 + 3 * Math.min(1, b / WHITE))
  if (b >= DOTS) {
    dots(drawing, polygons, color, evenOdd, spacing)
    return
  }
  lines(drawing, polygons, color, evenOdd, spacing, o.hatchAngle, o.penWidth)
  if (b < HATCH) lines(drawing, polygons, color, evenOdd, spacing, o.hatchAngle + 90, o.penWidth)
}

/**
 * Parallel lines at `angle`, inside the polygons. Neighbouring lines are joined to a zigzag where
 * the connection stays inside the shape, because every pen lift costs more than a second.
 * Lines shorter than the pen is wide are left out: the outline covers them already.
 */
function lines(drawing: Drawing, polygons: number[][], tone: number, evenOdd: boolean, spacing: number, angle: number, penWidth: number) {
  const a = (angle * Math.PI) / 180
  const cos = Math.cos(a)
  const sin = Math.sin(a)
  // Turn the shape so the hatch lines become horizontal
  const turned = polygons.map((poly) => {
    const out = new Array<number>(poly.length)
    for (let i = 0; i < poly.length; i += 2) {
      out[i] = poly[i] * cos + poly[i + 1] * sin
      out[i + 1] = -poly[i] * sin + poly[i + 1] * cos
    }
    return out
  })
  const [minY, maxY] = rangeY(turned)
  const finish = (zigzag: number[]) => {
    const points = new Array<number>(zigzag.length)
    for (let i = 0; i < zigzag.length; i += 2) {
      points[i] = zigzag[i] * cos - zigzag[i + 1] * sin
      points[i + 1] = zigzag[i] * sin + zigzag[i + 1] * cos
    }
    drawing.addPolyline(points, tone)
  }
  // Zigzags that ended in the row before and can go on
  let open: number[][] = []
  for (let y = minY + spacing / 2; y <= maxY; y += spacing) {
    const between = open.length ? insideRuns(turned, y - spacing / 2, evenOdd) : []
    const continued: number[][] = []
    for (const [x0, x1] of insideRuns(turned, y, evenOdd)) {
      if (x1 - x0 < penWidth) continue
      let best = -1
      let bestStep = 3 * spacing
      let toLeft = true
      open.forEach((zigzag, i) => {
        const x = zigzag[zigzag.length - 2]
        for (const left of [true, false]) {
          const step = Math.abs((left ? x0 : x1) - x)
          const middle = ((left ? x0 : x1) + x) / 2
          const inside = between.some(([a, b]) => middle > a - penWidth / 2 && middle < b + penWidth / 2)
          if (step < bestStep && inside) {
            best = i
            bestStep = step
            toLeft = left
          }
        }
      })
      const zigzag = best >= 0 ? open.splice(best, 1)[0] : []
      if (toLeft) zigzag.push(x0, y, x1, y)
      else zigzag.push(x1, y, x0, y)
      continued.push(zigzag)
    }
    open.forEach(finish)
    open = continued
  }
  open.forEach(finish)
}

function dots(drawing: Drawing, polygons: number[][], tone: number, evenOdd: boolean, spacing: number) {
  const [minY, maxY] = rangeY(polygons)
  let minX = Infinity
  for (const poly of polygons) for (let i = 0; i < poly.length; i += 2) minX = Math.min(minX, poly[i])
  for (let y = minY + spacing / 2; y <= maxY; y += spacing) {
    for (const [x0, x1] of insideRuns(polygons, y, evenOdd)) {
      for (let x = minX + Math.ceil((x0 - minX) / spacing) * spacing; x <= x1; x += spacing) {
        // A short dab, so the pen really goes down
        drawing.add(x, y, x + 0.05, y, tone)
      }
    }
  }
}

function rangeY(polygons: number[][]): [number, number] {
  let minY = Infinity
  let maxY = -Infinity
  for (const poly of polygons) {
    for (let i = 1; i < poly.length; i += 2) {
      minY = Math.min(minY, poly[i])
      maxY = Math.max(maxY, poly[i])
    }
  }
  return [minY, maxY]
}

/** Parts of the horizontal line at `y` that are inside the polygons (each one closed implicitly). */
export function insideRuns(polygons: number[][], y: number, evenOdd: boolean): [number, number][] {
  const hits: [number, number][] = []
  for (const poly of polygons) {
    const n = poly.length / 2
    if (n < 2) continue
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const ay = poly[i * 2 + 1]
      const by = poly[j * 2 + 1]
      if (ay === by || y < Math.min(ay, by) || y >= Math.max(ay, by)) continue
      const t = (y - ay) / (by - ay)
      hits.push([poly[i * 2] + t * (poly[j * 2] - poly[i * 2]), by > ay ? 1 : -1])
    }
  }
  hits.sort((p, q) => p[0] - q[0])
  const runs: [number, number][] = []
  let winding = 0
  for (let i = 0; i < hits.length - 1; i++) {
    winding += evenOdd ? 1 : hits[i][1]
    const inside = evenOdd ? winding % 2 === 1 : winding !== 0
    if (inside && hits[i + 1][0] > hits[i][0]) {
      const last = runs[runs.length - 1]
      if (last && last[1] === hits[i][0]) last[1] = hits[i + 1][0]
      else runs.push([hits[i][0], hits[i + 1][0]])
    }
  }
  return runs
}
