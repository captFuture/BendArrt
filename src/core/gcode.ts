import type { Pen } from './pens'

/**
 * G-code for the Klipper polardrawing macros (makelangelo_klipper, polardrawing/config/macros.cfg):
 * origin in the center of the drawing area, Y down, mm, absolute coordinates.
 * Same output format as HexaBotArt's gcodeout_klipper.pde, which is proven on the machine.
 */
export interface GcodeOptions {
  paperWidth: number
  paperHeight: number
  /** mm/min with the pen up */
  travelFeed: number
  /** mm/min with the pen down */
  drawFeed: number
  /** Frame around the paper, drawn with the first pen */
  border: boolean
  /** Leave out moves that go nowhere. Off only to reproduce old files in tests. */
  skipZeroMoves?: boolean
}

export interface GcodeStats {
  lines: number
  drawMm: number
  travelMm: number
  penLifts: number
  toolChanges: number
  /** Estimated machine time without homing and pen changes */
  seconds: number
}

// From printer.cfg: max_accel, Klipper's default square_corner_velocity, and the time of one
// PEN_UP/PEN_DOWN (smooth_steps * smooth_step_delay + smooth_settle_delay).
const ACCEL = 600
const SQUARE_CORNER_VELOCITY = 5
const PEN_MOVE_SECONDS = 0.7

/** `pens[i]` is the pen of segment i. Pens are written from the highest number (light) down to 0. */
export function writeGcode(
  coords: ArrayLike<number>,
  segmentPens: Uint8Array,
  pens: Pen[],
  opt: GcodeOptions,
  onlyPen?: number,
): { text: string; stats: GcodeStats } {
  const out = ['START_PRINT', 'G21', 'G90', 'TOOL_RESET', '']
  const used = usedPens(segmentPens)
  const borderPen = used[0]
  const hx = opt.paperWidth / 2
  const hy = opt.paperHeight / 2
  const time = new TimeEstimate()
  const stats: GcodeStats = { lines: 0, drawMm: 0, travelMm: 0, penLifts: 0, toolChanges: 0, seconds: 0 }

  let x = 0
  let y = 0
  let down = false
  let mode: '' | 'travel' | 'draw' = ''

  const penUp = () => {
    if (!down) return
    out.push('PEN_UP')
    down = false
    stats.penLifts++
    time.penMove()
  }
  const travel = (tx: number, ty: number) => {
    penUp()
    out.push(`G0 X${fmt(tx)} Y${fmt(ty)}${mode !== 'travel' ? ` F${Math.round(opt.travelFeed)}` : ''}`)
    mode = 'travel'
    stats.travelMm += Math.hypot(tx - x, ty - y)
    time.move(tx - x, ty - y, opt.travelFeed / 60)
    x = tx
    y = ty
  }
  const draw = (tx: number, ty: number) => {
    if (!down) {
      out.push('PEN_DOWN')
      down = true
      time.penMove()
    }
    out.push(`G1 X${fmt(tx)} Y${fmt(ty)}${mode !== 'draw' ? ` F${Math.round(opt.drawFeed)}` : ''}`)
    mode = 'draw'
    stats.drawMm += Math.hypot(tx - x, ty - y)
    time.move(tx - x, ty - y, opt.drawFeed / 60)
    x = tx
    y = ty
  }

  for (const pen of onlyPen === undefined ? used : used.filter((p) => p === onlyPen)) {
    const name = gcodeName(pens[pen])
    out.push(`;(Pen ${pen}: ${name})`, `TOOL_CHANGE T=${pen} NAME="${name}"`)
    mode = ''
    stats.toolChanges++

    if (opt.border && pen === borderPen) {
      out.push(';(Draw border)')
      travel(-hx, -hy)
      draw(hx, -hy)
      draw(hx, hy)
      draw(-hx, hy)
      draw(-hx, -hy)
      penUp()
      out.push('')
    }

    for (let i = 0; i < segmentPens.length; i++) {
      if (segmentPens[i] !== pen) continue
      const x1 = snap(clamp(coords[i * 4], hx))
      const y1 = snap(clamp(coords[i * 4 + 1], hy))
      const x2 = snap(clamp(coords[i * 4 + 2], hx))
      const y2 = snap(clamp(coords[i * 4 + 3], hy))
      if (opt.skipZeroMoves !== false && x1 === x2 && y1 === y2) continue
      if (x !== x1 || y !== y1) penUp()
      if (!down) travel(x1, y1)
      draw(x2, y2)
      stats.lines++
    }
    penUp()
    out.push('')
  }

  out.push('END_PRINT')
  stats.seconds = time.seconds
  out.push(
    `;(Drew ${stats.lines} lines, ${(stats.drawMm / 1000).toFixed(1)} m, travel ${(stats.travelMm / 1000).toFixed(1)} m)`,
  )
  return { text: out.join('\n') + '\n', stats }
}

/** Pens that have lines, in the order they are drawn. */
export function usedPens(segmentPens: Uint8Array): number[] {
  return [...new Set(segmentPens)].sort((a, b) => b - a)
}

/** Plain ASCII and nothing that ends a Klipper command or breaks the quotes. */
export function gcodeName(pen: Pen): string {
  const umlauts: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' }
  return `${pen.id} ${pen.name}`
    .replace(/[äöüÄÖÜß]/g, (c) => umlauts[c])
    .normalize('NFD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/["';#*{}\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v))
// "+ 0" turns -0 into 0 so it never prints as "-0.00"
const snap = (v: number) => Math.round(v * 100) / 100 + 0
const fmt = (v: number) => snap(v).toFixed(2)

/** Move times with Klipper's cornering rule, without look-ahead over several short moves. */
export class TimeEstimate {
  seconds = 0
  private previous: { ux: number; uy: number; length: number; v: number; entry: number } | null = null

  move(dx: number, dy: number, v: number) {
    const length = Math.hypot(dx, dy)
    if (length === 0) return
    const ux = dx / length
    const uy = dy / length
    let corner = 0
    if (this.previous) {
      const cos = -(this.previous.ux * ux + this.previous.uy * uy)
      const sinHalf = Math.sqrt(Math.max(0, (1 - cos) / 2))
      const deviation = (SQUARE_CORNER_VELOCITY ** 2 * (Math.SQRT2 - 1)) / ACCEL
      const limit = sinHalf > 0.999999 ? Infinity : Math.sqrt((ACCEL * deviation * sinHalf) / (1 - sinHalf))
      corner = Math.min(limit, v, this.previous.v)
      this.finish(corner)
    }
    this.previous = { ux, uy, length, v, entry: corner }
  }

  penMove() {
    this.finish(0)
    this.seconds += PEN_MOVE_SECONDS
  }

  private finish(exit: number) {
    const m = this.previous
    if (!m) return
    this.previous = null
    const reachable = Math.sqrt((2 * ACCEL * m.length + m.entry ** 2 + exit ** 2) / 2)
    const peak = Math.max(m.entry, exit, Math.min(m.v, reachable))
    const ramps = (2 * peak ** 2 - m.entry ** 2 - exit ** 2) / (2 * ACCEL)
    this.seconds += (2 * peak - m.entry - exit) / ACCEL + Math.max(0, m.length - ramps) / peak
  }
}
