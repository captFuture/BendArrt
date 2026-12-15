import type { VectorShape, VectorSource } from './vector'

/**
 * DXF reader (ASCII DXF, port of HexaBotArt's DxfParser.pde with some additions):
 * LINE, LWPOLYLINE, POLYLINE with bulges, CIRCLE, ARC, ELLIPSE, SPLINE, POINT, HATCH and INSERT
 * of blocks (nested). Colors from the entity, its layer or its block. Units from $INSUNITS.
 * DXF has Y pointing up, so Y is flipped here.
 */

interface Pair {
  code: number
  value: string
}

interface Entity {
  type: string
  pairs: Pair[]
}

type Matrix = [number, number, number, number, number, number]

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]
/** $INSUNITS to mm; unknown units are treated as mm */
const UNITS: Record<number, number> = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000, 8: 0.0000254, 9: 0.0254, 10: 914.4, 13: 0.001, 14: 100 }
const MAX_INSERT_DEPTH = 8

export function importDxf(text: string): VectorSource {
  const lines = text.split(/\r?\n/)
  const pairs: Pair[] = []
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10)
    if (!Number.isNaN(code)) pairs.push({ code, value: lines[i + 1].trim() })
  }
  if (!pairs.some((p) => p.code === 0 && p.value === 'SECTION')) {
    throw new Error('Die Datei ist keine DXF-Datei im Textformat.')
  }

  const header = section(pairs, 'HEADER')
  const unitsAt = header.findIndex((p) => p.code === 9 && p.value === '$INSUNITS')
  const mmPerUnit = unitsAt >= 0 ? (UNITS[parseInt(header[unitsAt + 1]?.value, 10)] ?? 1) : 1

  const layers = new Map<string, number>()
  for (const e of entities(section(pairs, 'TABLES'))) {
    if (e.type !== 'LAYER') continue
    const name = get(e, 2, '0')
    const trueColor = get(e, 420, '')
    layers.set(name, trueColor ? parseInt(trueColor, 10) & 0xffffff : aciColor(Math.abs(num(e, 62, 7))))
  }

  const blocks = new Map<string, Entity[]>()
  let block: Entity[] | null = null
  for (const e of entities(section(pairs, 'BLOCKS'))) {
    if (e.type === 'BLOCK') blocks.set(get(e, 2, ''), (block = []))
    else if (e.type === 'ENDBLK') block = null
    else block?.push(e)
  }

  const shapes: VectorShape[] = []
  const skipped = new Set<string>()

  const colorOf = (e: Entity, blockColor: number) => {
    const trueColor = get(e, 420, '')
    if (trueColor) return parseInt(trueColor, 10) & 0xffffff
    const aci = num(e, 62, 256)
    if (aci === 0) return blockColor
    if (aci === 256) return layers.get(get(e, 8, '0')) ?? 0
    return aciColor(aci)
  }

  const process = (list: Entity[], m: Matrix, blockColor: number, depth: number) => {
    for (let i = 0; i < list.length; i++) {
      const e = list[i]
      const color = colorOf(e, blockColor)
      const emit = (points: number[], fill = false) => {
        if (points.length < 4) return
        shapes.push({ paths: [transform(points, m)], stroke: fill ? null : color, fill: fill ? color : null, evenOdd: true })
      }
      switch (e.type) {
        case 'LINE':
          emit([num(e, 10), num(e, 20), num(e, 11), num(e, 21)])
          break
        case 'CIRCLE':
          emit(arcPoints(num(e, 10), num(e, 20), num(e, 40), 0, 2 * Math.PI))
          break
        case 'ARC': {
          const start = (num(e, 50) * Math.PI) / 180
          let sweep = (num(e, 51) * Math.PI) / 180 - start
          while (sweep <= 0) sweep += 2 * Math.PI
          emit(arcPoints(num(e, 10), num(e, 20), num(e, 40), start, sweep))
          break
        }
        case 'ELLIPSE':
          emit(ellipsePoints(e))
          break
        case 'LWPOLYLINE':
          emit(lwPolyline(e))
          break
        case 'POLYLINE': {
          const vertices: [number, number, number][] = []
          while (list[i + 1]?.type === 'VERTEX') {
            const v = list[++i]
            vertices.push([num(v, 10), num(v, 20), num(v, 42)])
          }
          if (list[i + 1]?.type === 'SEQEND') i++
          emit(bulgePolyline(vertices, (num(e, 70) & 1) !== 0))
          break
        }
        case 'SPLINE':
          emit(spline(e))
          break
        case 'POINT':
          emit([num(e, 10), num(e, 20), num(e, 10) + 0.05 / mmPerUnit, num(e, 20)])
          break
        case 'HATCH': {
          const loops = hatchLoops(e)
          if (!loops.length) break
          if (get(e, 70, '0') === '1') shapes.push({ paths: loops.map((l) => transform(l, m)), stroke: null, fill: color, evenOdd: true })
          else for (const loop of loops) emit(loop)
          break
        }
        case 'INSERT': {
          const content = blocks.get(get(e, 2, ''))
          if (!content || depth >= MAX_INSERT_DEPTH) break
          const angle = (num(e, 50) * Math.PI) / 180
          const sx = num(e, 41, 1)
          const sy = num(e, 42, 1)
          const local: Matrix = [
            Math.cos(angle) * sx, Math.sin(angle) * sx,
            -Math.sin(angle) * sy, Math.cos(angle) * sy,
            num(e, 10), num(e, 20),
          ]
          process(content, multiply(m, local), color, depth + 1)
          break
        }
        default:
          if (['TEXT', 'MTEXT', 'ATTRIB', 'ATTDEF'].includes(e.type)) skipped.add('Text (vorher in Linien umwandeln)')
          else if (['DIMENSION', 'LEADER', 'MLEADER'].includes(e.type)) skipped.add('Bemaßungen')
          else if (['SOLID', '3DFACE', 'IMAGE', 'WIPEOUT'].includes(e.type)) skipped.add(e.type)
      }
    }
  }
  process(entities(section(pairs, 'ENTITIES')), IDENTITY, 0, 0)

  // Flip Y: DXF counts upwards, paper and G-code downwards
  for (const shape of shapes) for (const path of shape.paths) for (let i = 1; i < path.length; i += 2) path[i] = -path[i]
  return { shapes, mmPerUnit, skipped: [...skipped] }
}

function section(pairs: Pair[], name: string): Pair[] {
  for (let i = 0; i + 1 < pairs.length; i++) {
    if (pairs[i].code === 0 && pairs[i].value === 'SECTION' && pairs[i + 1].code === 2 && pairs[i + 1].value === name) {
      let end = i + 2
      while (end < pairs.length && !(pairs[end].code === 0 && pairs[end].value === 'ENDSEC')) end++
      return pairs.slice(i + 2, end)
    }
  }
  return []
}

function entities(pairs: Pair[]): Entity[] {
  const out: Entity[] = []
  for (const pair of pairs) {
    if (pair.code === 0) out.push({ type: pair.value, pairs: [] })
    else out[out.length - 1]?.pairs.push(pair)
  }
  return out
}

function get(e: Entity, code: number, fallback: string): string {
  return e.pairs.find((p) => p.code === code)?.value ?? fallback
}

function num(e: Entity, code: number, fallback = 0): number {
  const v = parseFloat(get(e, code, ''))
  return Number.isFinite(v) ? v : fallback
}

function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ]
}

function transform(points: number[], m: Matrix): number[] {
  const out = new Array<number>(points.length)
  for (let i = 0; i < points.length; i += 2) {
    out[i] = m[0] * points[i] + m[2] * points[i + 1] + m[4]
    out[i + 1] = m[1] * points[i] + m[3] * points[i + 1] + m[5]
  }
  return out
}

/** Steps on a circle of radius r, at most 1/1000 of r off the true circle, at least 8 per turn */
function arcSteps(sweep: number): number {
  return Math.max(2, Math.ceil(Math.abs(sweep) / Math.min(Math.PI / 4, 2 * Math.acos(1 - 0.001))))
}

function arcPoints(cx: number, cy: number, r: number, start: number, sweep: number): number[] {
  if (r <= 0) return []
  const steps = arcSteps(sweep)
  const out: number[] = []
  for (let i = 0; i <= steps; i++) {
    const a = start + (sweep * i) / steps
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a))
  }
  return out
}

function ellipsePoints(e: Entity): number[] {
  const cx = num(e, 10)
  const cy = num(e, 20)
  const mx = num(e, 11)
  const my = num(e, 21)
  const ratio = num(e, 40, 1)
  const t0 = num(e, 41, 0)
  let sweep = num(e, 42, 2 * Math.PI) - t0
  while (sweep <= 0) sweep += 2 * Math.PI
  const major = Math.hypot(mx, my)
  const rot = Math.atan2(my, mx)
  const steps = arcSteps(sweep)
  const out: number[] = []
  for (let i = 0; i <= steps; i++) {
    const t = t0 + (sweep * i) / steps
    const ex = major * Math.cos(t)
    const ey = major * ratio * Math.sin(t)
    out.push(cx + ex * Math.cos(rot) - ey * Math.sin(rot), cy + ex * Math.sin(rot) + ey * Math.cos(rot))
  }
  return out
}

function lwPolyline(e: Entity): number[] {
  const vertices: [number, number, number][] = []
  for (const p of e.pairs) {
    if (p.code === 10) vertices.push([parseFloat(p.value), 0, 0])
    else if (p.code === 20 && vertices.length) vertices[vertices.length - 1][1] = parseFloat(p.value)
    else if (p.code === 42 && vertices.length) vertices[vertices.length - 1][2] = parseFloat(p.value)
  }
  return bulgePolyline(vertices, (num(e, 70) & 1) !== 0)
}

/** A bulge on a vertex makes the segment to the next vertex an arc: bulge = tan(angle / 4) */
function bulgePolyline(vertices: [number, number, number][], closed: boolean): number[] {
  if (!vertices.length) return []
  const out = [vertices[0][0], vertices[0][1]]
  const count = closed ? vertices.length : vertices.length - 1
  for (let i = 0; i < count; i++) {
    const [x1, y1, bulge] = vertices[i]
    const [x2, y2] = vertices[(i + 1) % vertices.length]
    const d = Math.hypot(x2 - x1, y2 - y1)
    if (Math.abs(bulge) < 1e-9 || d < 1e-12) {
      out.push(x2, y2)
      continue
    }
    const theta = 4 * Math.atan(bulge)
    const r = d / (2 * Math.sin(theta / 2))
    const h = r * Math.cos(theta / 2)
    const cx = (x1 + x2) / 2 - ((y2 - y1) / d) * h
    const cy = (y1 + y2) / 2 + ((x2 - x1) / d) * h
    const start = Math.atan2(y1 - cy, x1 - cx)
    out.push(...arcPoints(cx, cy, Math.abs(r), start, theta).slice(2))
  }
  return out
}

/** B-spline from its control points and knots (de Boor), or through its fit points */
function spline(e: Entity): number[] {
  const degree = num(e, 71, 3)
  const knots = e.pairs.filter((p) => p.code === 40).map((p) => parseFloat(p.value))
  const weights = e.pairs.filter((p) => p.code === 41).map((p) => parseFloat(p.value))
  const control: number[][] = []
  const fit: number[][] = []
  for (const p of e.pairs) {
    if (p.code === 10) control.push([parseFloat(p.value), 0])
    else if (p.code === 20 && control.length) control[control.length - 1][1] = parseFloat(p.value)
    else if (p.code === 11) fit.push([parseFloat(p.value), 0])
    else if (p.code === 21 && fit.length) fit[fit.length - 1][1] = parseFloat(p.value)
  }
  if (control.length <= degree || knots.length !== control.length + degree + 1) return fit.flat()

  const rational = weights.length === control.length
  const lo = knots[degree]
  const hi = knots[knots.length - degree - 1]
  const steps = Math.max(16, control.length * 12)
  const out: number[] = []
  for (let s = 0; s <= steps; s++) {
    const t = Math.min(lo + ((hi - lo) * s) / steps, hi - 1e-12 * (hi - lo))
    let k = degree
    while (k < knots.length - degree - 2 && t >= knots[k + 1]) k++
    const d = Array.from({ length: degree + 1 }, (_, j) => {
      const [x, y] = control[j + k - degree]
      const w = rational ? weights[j + k - degree] : 1
      return [x * w, y * w, w]
    })
    for (let r = 1; r <= degree; r++) {
      for (let j = degree; j >= r; j--) {
        const i = j + k - degree
        const alpha = (t - knots[i]) / (knots[i + degree - r + 1] - knots[i] || 1)
        for (let c = 0; c < 3; c++) d[j][c] = (1 - alpha) * d[j - 1][c] + alpha * d[j][c]
      }
    }
    out.push(d[degree][0] / d[degree][2], d[degree][1] / d[degree][2])
  }
  return out
}

/** Boundary loops of a HATCH: polyline loops and edge loops made of lines and arcs */
function hatchLoops(e: Entity): number[][] {
  const p = e.pairs
  let i = p.findIndex((x) => x.code === 91)
  if (i < 0) return []
  const count = parseInt(p[i].value, 10)
  i++
  const loops: number[][] = []
  const value = (code: number) => (p[i]?.code === code ? parseFloat(p[i++].value) : 0)

  for (let loop = 0; loop < count && p[i]?.code === 92; loop++) {
    const flags = parseInt(p[i++].value, 10)
    let points: number[] = []
    if (flags & 2) {
      let bulges = false
      while (i < p.length && p[i].code !== 93) {
        if (p[i].code === 72) bulges = p[i].value !== '0'
        i++
      }
      const n = value(93)
      const vertices: [number, number, number][] = []
      for (let v = 0; v < n; v++) vertices.push([value(10), value(20), bulges ? value(42) : 0])
      points = bulgePolyline(vertices, true)
    } else {
      const edges = value(93)
      for (let ed = 0; ed < edges && p[i]?.code === 72; ed++) {
        const type = parseInt(p[i++].value, 10)
        if (type === 1) {
          const [x1, y1, x2, y2] = [value(10), value(20), value(11), value(21)]
          if (!points.length) points.push(x1, y1)
          points.push(x2, y2)
        } else if (type === 2) {
          const [cx, cy, r, a1, a2] = [value(10), value(20), value(40), value(50), value(51)]
          const ccw = value(73) !== 0
          const start = ((ccw ? a1 : -a1) * Math.PI) / 180
          let sweep = (((ccw ? a2 : -a2) - (ccw ? a1 : -a1)) * Math.PI) / 180
          if (ccw) while (sweep <= 0) sweep += 2 * Math.PI
          else while (sweep >= 0) sweep -= 2 * Math.PI
          const arc = arcPoints(cx, cy, r, start, sweep)
          points.push(...(points.length ? arc.slice(2) : arc))
        } else {
          // Ellipse and spline edges are not read; skip to the next loop
          while (i < p.length && p[i].code !== 92 && p[i].code !== 97) i++
          break
        }
      }
    }
    if (points.length >= 4) loops.push(points)
    // Skip source object references etc. up to the next loop
    while (i < p.length && p[i].code !== 92 && loop < count - 1) i++
  }
  return loops
}

/** AutoCAD Color Index: exact for 1-9 and the greys, a hue sweep for the rest (as in HexaBotArt) */
export function aciColor(aci: number): number {
  const basic = [0, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0x000000, 0x414141, 0x808080]
  if (aci >= 1 && aci <= 9) return basic[aci]
  if (aci >= 250 && aci <= 255) {
    const g = Math.round(60 + ((aci - 250) / 5) * 195)
    return (g << 16) | (g << 8) | g
  }
  if (aci >= 10 && aci <= 249) {
    const h = (((aci - 10) / 239) * 360) % 360
    const x = 1 - Math.abs(((h / 60) % 2) - 1)
    const [r, g, b] = h < 60 ? [1, x, 0] : h < 120 ? [x, 1, 0] : h < 180 ? [0, 1, x] : h < 240 ? [0, x, 1] : h < 300 ? [x, 0, 1] : [1, 0, x]
    return (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255)
  }
  return 0
}
