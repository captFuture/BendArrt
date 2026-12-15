import { usedPens } from './gcode'

/**
 * Reorders the lines of each pen to save time on the machine. Nothing is drawn differently:
 * - connected lines stay connected, but are drawn in the order (and direction) that keeps the
 *   next start close to the last end (nearest neighbour)
 * - a gap no wider than the pen is drawn across instead of lifting the pen. The round tips of the
 *   two line ends touch there already, and a lift costs 1.4 s.
 */
export interface OptimizeOptions {
  /** Largest gap in mm that is drawn across */
  join: number
  /** Position of the pen before the first line */
  startX: number
  startY: number
}

/** Dots of a fill pattern are shorter than this; they stay separate */
const DOT = 0.2

export function optimizePath(
  coords: ArrayLike<number>,
  segmentPens: Uint8Array,
  opt: OptimizeOptions,
): { coords: Float32Array; pens: Uint8Array } {
  const out = { coords: new Float32Array(segmentPens.length * 4), pens: new Uint8Array(segmentPens.length), count: 0 }
  const add = (pen: number, x1: number, y1: number, x2: number, y2: number) => {
    if (out.count >= out.pens.length) {
      const coords = new Float32Array(out.coords.length * 2 + 64)
      coords.set(out.coords)
      out.coords = coords
      const pens = new Uint8Array(out.pens.length * 2 + 16)
      pens.set(out.pens)
      out.pens = pens
    }
    out.coords.set([x1, y1, x2, y2], out.count * 4)
    out.pens[out.count++] = pen
  }

  let x = opt.startX
  let y = opt.startY
  for (const pen of usedPens(segmentPens)) {
    const chains = new Chains(coords, segmentPens, pen)
    let previousIsDot = true
    for (let left = chains.count; left > 0; left--) {
      const { chain, reversed } = chains.takeNearest(x, y)
      const { segments, from, to } = chains
      const a = from[chain]
      const b = to[chain]
      const [sx, sy] = chains.end(chain, reversed)
      const isDot = b - a === 1 && segmentLength(coords, segments[a]) < DOT
      const gap = Math.hypot(sx - x, sy - y)
      if (gap > 0 && gap <= opt.join && !isDot && !previousIsDot) add(pen, x, y, sx, sy)
      previousIsDot = isDot
      if (reversed) {
        for (let i = b - 1; i >= a; i--) {
          const at = segments[i] * 4
          add(pen, coords[at + 2], coords[at + 3], coords[at], coords[at + 1])
        }
      } else {
        for (let i = a; i < b; i++) {
          const at = segments[i] * 4
          add(pen, coords[at], coords[at + 1], coords[at + 2], coords[at + 3])
        }
      }
      ;[x, y] = chains.end(chain, !reversed)
    }
  }
  return { coords: out.coords.slice(0, out.count * 4), pens: out.pens.slice(0, out.count) }
}

const segmentLength = (c: ArrayLike<number>, i: number) =>
  Math.hypot(c[i * 4 + 2] - c[i * 4], c[i * 4 + 3] - c[i * 4 + 1])

/** The connected lines of one pen, with a grid over both ends of each for nearest-end searches. */
class Chains {
  /** Segment numbers of all chains, one after the other */
  readonly segments: number[] = []
  /** Range of each chain in `segments` */
  readonly from: number[] = []
  readonly to: number[] = []
  get count() {
    return this.from.length
  }

  private readonly coords: ArrayLike<number>
  private readonly taken: Uint8Array
  private left: number

  private cell = 1
  private cols = 1
  private rows = 1
  private minX = 0
  private minY = 0
  private gridSize = 0
  /** Linked list of ends per cell; end = chain * 2 + (1 for the last point) */
  private head = new Int32Array(0)
  private next = new Int32Array(0)

  constructor(coords: ArrayLike<number>, segmentPens: Uint8Array, pen: number) {
    this.coords = coords
    let last = -1
    for (let i = 0; i < segmentPens.length; i++) {
      if (segmentPens[i] !== pen) continue
      const connected =
        last >= 0 && coords[i * 4] === coords[last * 4 + 2] && coords[i * 4 + 1] === coords[last * 4 + 3]
      if (!connected) {
        if (last >= 0) this.to.push(this.segments.length)
        this.from.push(this.segments.length)
      }
      this.segments.push(i)
      last = i
    }
    if (last >= 0) this.to.push(this.segments.length)
    this.left = this.from.length
    this.taken = new Uint8Array(this.left)
    this.next = new Int32Array(this.left * 2)
    this.buildGrid()
  }

  /** First point of a chain, or its last one */
  end(chain: number, last: boolean): [number, number] {
    const at = last ? this.segments[this.to[chain] - 1] * 4 + 2 : this.segments[this.from[chain]] * 4
    return [this.coords[at], this.coords[at + 1]]
  }

  takeNearest(x: number, y: number): { chain: number; reversed: boolean } {
    // With few chains left most cells are empty and the search gets slow
    if (this.left < this.gridSize / 4) this.buildGrid()
    const cx = Math.floor((x - this.minX) / this.cell)
    const cy = Math.floor((y - this.minY) / this.cell)
    const rings = Math.max(cx, this.cols - 1 - cx, cy, this.rows - 1 - cy, 0)
    let best = -1
    let bestDistance = Infinity
    for (let ring = 0; ring <= rings; ring++) {
      // Everything in this ring is at least (ring - 1) cells away
      if (best >= 0 && bestDistance <= ((ring - 1) * this.cell) ** 2 && ring > 0) break
      for (let row = Math.max(0, cy - ring); row <= Math.min(this.rows - 1, cy + ring); row++) {
        const edge = Math.abs(row - cy) === ring
        for (let col = cx - ring; col <= cx + ring; col += edge || ring === 0 ? 1 : 2 * ring) {
          if (col < 0 || col >= this.cols) continue
          for (let end = this.head[row * this.cols + col]; end >= 0; end = this.next[end]) {
            if (this.taken[end >> 1]) continue
            const [ex, ey] = this.end(end >> 1, (end & 1) === 1)
            const distance = (ex - x) ** 2 + (ey - y) ** 2
            if (distance < bestDistance || (distance === bestDistance && end < best)) {
              best = end
              bestDistance = distance
            }
          }
        }
      }
    }
    this.taken[best >> 1] = 1
    this.left--
    return { chain: best >> 1, reversed: (best & 1) === 1 }
  }

  private buildGrid() {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    const each = (visit: (end: number, x: number, y: number) => void) => {
      for (let end = 0; end < this.count * 2; end++) {
        if (this.taken[end >> 1]) continue
        const [x, y] = this.end(end >> 1, (end & 1) === 1)
        visit(end, x, y)
      }
    }
    each((_, x, y) => {
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    })
    this.gridSize = this.left
    this.minX = minX
    this.minY = minY
    const w = Math.max(maxX - minX, 1)
    const h = Math.max(maxY - minY, 1)
    this.cell = Math.max(Math.sqrt((w * h) / Math.max(1, this.left)), Math.max(w, h) / 2000)
    this.cols = Math.floor(w / this.cell) + 1
    this.rows = Math.floor(h / this.cell) + 1
    this.head = new Int32Array(this.cols * this.rows).fill(-1)
    each((end, x, y) => {
      const cell = Math.floor((y - minY) / this.cell) * this.cols + Math.floor((x - minX) / this.cell)
      this.next[end] = this.head[cell]
      this.head[cell] = end
    })
  }
}
