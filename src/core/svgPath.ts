/**
 * Turns SVG path data (the "d" attribute) into polylines. Curves and arcs are split into straight
 * lines that stay within `tolerance` of the true curve.
 */
export function flattenPath(d: string, tolerance: number): { points: number[]; closed: boolean }[] {
  const out: { points: number[]; closed: boolean }[] = []
  const r = new Reader(d)
  let current: number[] = []
  let x = 0
  let y = 0
  let startX = 0
  let startY = 0
  // Last control point, for the S and T shorthands
  let ctrlX = 0
  let ctrlY = 0
  let previous = ''

  const finish = (closed: boolean) => {
    if (current.length >= 4) out.push({ points: current, closed })
    current = []
  }
  const lineTo = (nx: number, ny: number) => {
    if (!current.length) current.push(x, y)
    current.push(nx, ny)
    x = nx
    y = ny
  }

  let command = ''
  while (r.more()) {
    const next = r.command()
    if (next) command = next
    else if (!command) throw new Error('Pfad beginnt nicht mit einem Befehl')
    const rel = command === command.toLowerCase()
    const ox = rel ? x : 0
    const oy = rel ? y : 0
    const upper = command.toUpperCase()

    switch (upper) {
      case 'M': {
        finish(false)
        x = r.number() + ox
        y = r.number() + oy
        startX = x
        startY = y
        current.push(x, y)
        // Further pairs after M are lines
        command = rel ? 'l' : 'L'
        break
      }
      case 'L':
        lineTo(r.number() + ox, r.number() + oy)
        break
      case 'H':
        lineTo(r.number() + ox, y)
        break
      case 'V':
        lineTo(x, r.number() + oy)
        break
      case 'C':
      case 'S': {
        let x1: number
        let y1: number
        if (upper === 'C') {
          x1 = r.number() + ox
          y1 = r.number() + oy
        } else {
          const smooth = 'CS'.includes(previous)
          x1 = smooth ? 2 * x - ctrlX : x
          y1 = smooth ? 2 * y - ctrlY : y
        }
        const x2 = r.number() + ox
        const y2 = r.number() + oy
        const ex = r.number() + ox
        const ey = r.number() + oy
        if (!current.length) current.push(x, y)
        cubic(current, x, y, x1, y1, x2, y2, ex, ey, tolerance, 0)
        ctrlX = x2
        ctrlY = y2
        x = ex
        y = ey
        break
      }
      case 'Q':
      case 'T': {
        let x1: number
        let y1: number
        if (upper === 'Q') {
          x1 = r.number() + ox
          y1 = r.number() + oy
        } else {
          const smooth = 'QT'.includes(previous)
          x1 = smooth ? 2 * x - ctrlX : x
          y1 = smooth ? 2 * y - ctrlY : y
        }
        const ex = r.number() + ox
        const ey = r.number() + oy
        if (!current.length) current.push(x, y)
        // A quadratic curve is a cubic with these control points
        cubic(current, x, y, x + (2 / 3) * (x1 - x), y + (2 / 3) * (y1 - y), ex + (2 / 3) * (x1 - ex), ey + (2 / 3) * (y1 - ey), ex, ey, tolerance, 0)
        ctrlX = x1
        ctrlY = y1
        x = ex
        y = ey
        break
      }
      case 'A': {
        const rx = Math.abs(r.number())
        const ry = Math.abs(r.number())
        const rotation = r.number()
        const large = r.flag()
        const sweep = r.flag()
        const ex = r.number() + ox
        const ey = r.number() + oy
        if (!current.length) current.push(x, y)
        arc(current, x, y, rx, ry, rotation, large, sweep, ex, ey, tolerance)
        x = ex
        y = ey
        break
      }
      case 'Z':
        if (current.length) {
          if (x !== startX || y !== startY) current.push(startX, startY)
          finish(true)
        }
        x = startX
        y = startY
        break
      default:
        throw new Error(`Unbekannter Pfad-Befehl ${command}`)
    }
    previous = upper
    if (upper === 'Z') command = ''
  }
  finish(false)
  return out
}

function cubic(
  out: number[],
  x0: number, y0: number, x1: number, y1: number,
  x2: number, y2: number, x3: number, y3: number,
  tolerance: number, depth: number,
) {
  // Flat enough when both control points are close to the chord
  const dx = x3 - x0
  const dy = y3 - y0
  const length = Math.hypot(dx, dy)
  const d1 = length ? Math.abs((x1 - x0) * dy - (y1 - y0) * dx) / length : Math.hypot(x1 - x0, y1 - y0)
  const d2 = length ? Math.abs((x2 - x0) * dy - (y2 - y0) * dx) / length : Math.hypot(x2 - x0, y2 - y0)
  if (depth > 16 || Math.max(d1, d2) <= tolerance) {
    out.push(x3, y3)
    return
  }
  const ax = (x0 + x1) / 2, ay = (y0 + y1) / 2
  const bx = (x1 + x2) / 2, by = (y1 + y2) / 2
  const cx = (x2 + x3) / 2, cy = (y2 + y3) / 2
  const abx = (ax + bx) / 2, aby = (ay + by) / 2
  const bcx = (bx + cx) / 2, bcy = (by + cy) / 2
  const mx = (abx + bcx) / 2, my = (aby + bcy) / 2
  cubic(out, x0, y0, ax, ay, abx, aby, mx, my, tolerance, depth + 1)
  cubic(out, mx, my, bcx, bcy, cx, cy, x3, y3, tolerance, depth + 1)
}

/** Elliptical arc, SVG 1.1 appendix F.6.5 (endpoint to center parameterization) */
function arc(
  out: number[], x1: number, y1: number, rx: number, ry: number, rotationDeg: number,
  large: boolean, sweep: boolean, x2: number, y2: number, tolerance: number,
) {
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) {
    out.push(x2, y2)
    return
  }
  const phi = (rotationDeg * Math.PI) / 180
  const cos = Math.cos(phi)
  const sin = Math.sin(phi)
  const dx = (x1 - x2) / 2
  const dy = (y1 - y2) / 2
  const x1p = cos * dx + sin * dy
  const y1p = -sin * dx + cos * dy
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry)
  if (lambda > 1) {
    rx *= Math.sqrt(lambda)
    ry *= Math.sqrt(lambda)
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p
  const factor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den))
  const cxp = (factor * rx * y1p) / ry
  const cyp = (-factor * ry * x1p) / rx
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2
  const angle = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
  const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
  let delta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
  if (!sweep && delta > 0) delta -= 2 * Math.PI
  if (sweep && delta < 0) delta += 2 * Math.PI

  const radius = Math.max(rx, ry)
  const maxStep = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tolerance / radius))) || Math.PI / 18
  const steps = Math.max(1, Math.ceil(Math.abs(delta) / maxStep))
  for (let i = 1; i < steps; i++) {
    const t = theta1 + (delta * i) / steps
    const ex = rx * Math.cos(t)
    const ey = ry * Math.sin(t)
    out.push(cx + cos * ex - sin * ey, cy + sin * ex + cos * ey)
  }
  out.push(x2, y2)
}

/** Reads SVG path data, including "1.5.5" (two numbers) and arc flags without separators. */
class Reader {
  private at = 0
  constructor(private s: string) {}

  private skip() {
    while (this.at < this.s.length && /[\s,]/.test(this.s[this.at])) this.at++
  }

  more() {
    this.skip()
    return this.at < this.s.length
  }

  command(): string | null {
    this.skip()
    const c = this.s[this.at]
    if (c && /[MmLlHhVvCcSsQqTtAaZz]/.test(c)) {
      this.at++
      return c
    }
    return null
  }

  number(): number {
    this.skip()
    const m = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(this.s.slice(this.at, this.at + 40))
    if (!m) throw new Error(`Zahl erwartet bei Zeichen ${this.at}`)
    this.at += m[0].length
    return parseFloat(m[0])
  }

  flag(): boolean {
    this.skip()
    const c = this.s[this.at++]
    if (c !== '0' && c !== '1') throw new Error(`Bogen-Flag erwartet bei Zeichen ${this.at}`)
    return c === '1'
  }
}
