import { grayTone } from './drawing'
import type { Gray } from './image'

/**
 * Path finders "Original" and "Quadrate" (ports of PFM_original.pde and PFM_squares.pde, based on
 * Scott Cooper's "Death to Sharpie"): start at a dark spot, keep moving along the darkest nearby
 * line and lighten what was drawn.
 */
export interface SquiggleParams {
  variant: 'original' | 'squares'
  /** Image resolution */
  pxPerMm: number
  /** Real line width of the pen; this much of the image is lightened by one stroke */
  penWidthMm: number
  /** Longest single line */
  lineLengthMm: number
  /** How much one stroke lightens the image (0..255). HexaBotArt: 50 */
  lighten: number
  /** Line density, 0..1: share of the image darkness to draw */
  coverage: number
  /** Lines before the pen is lifted */
  strokeLength: number
  seed: number
  maxLines: number
}

export interface Stroke {
  /** Pixel coordinates x, y, x, y, ... */
  points: number[]
  /** Color 0xRRGGBB that decides the pen: one for the whole stroke or one per line */
  tone: number | number[]
  progress: number
}

const STROKES_TILL_FIRST_CHANGE = 190
const SQUARE_SIZE = 10
/** Lines a stroke may spend in finished squares; each new stroke costs a pen lift */
const MAX_IDLE = 10
/** Share of the darkness left undrawn; the last bits are tiny strokes all over the paper */
const REST = 0.05
const DEG = Math.PI / 180

/** Yields polylines in pixel coordinates. Modifies `gray`. */
export function* squiggles(gray: Gray, p: SquiggleParams): Generator<Stroke> {
  const { data, width, height } = gray
  // `data` gets lighter with every stroke; the pens follow the untouched picture
  const picture = data.slice()
  const random = mulberry32(p.seed)
  const lineLength = Math.max(2, p.lineLengthMm * p.pxPerMm)
  const brush = Math.max(1, p.penWidthMm * p.pxPerMm)
  const squares = p.variant === 'squares'
  const directions = squares ? 200 : 13

  // Scaled for the whole picture. Stopping early instead would leave the light areas empty.
  for (let i = 0; i < data.length; i++) data[i] = 255 - (255 - data[i]) * p.coverage

  const cols = Math.ceil(width / SQUARE_SIZE)
  const squareOf = (x: number, y: number) => Math.floor(y / SQUARE_SIZE) * cols + Math.floor(x / SQUARE_SIZE)
  const squareSums = new Float64Array(cols * Math.ceil(height / SQUARE_SIZE))
  const squareAreas = new Float64Array(squareSums.length)
  for (let i = 0; i < data.length; i++) {
    const square = squareOf(i % width, Math.floor(i / width))
    squareSums[square] += data[i]
    squareAreas[square]++
  }
  /** What a square still lacks. Too many lines in one square do not make up for another one. */
  const missing = (square: number) => Math.max(0, squareAreas[square] * 255 - squareSums[square])
  let darkness = 0
  for (let i = 0; i < squareSums.length; i++) darkness += missing(i)
  const startDarkness = darkness
  const stopAt = startDarkness * REST
  if (startDarkness < 1) return

  let nextX = 0
  let nextY = 0
  let best = 0

  const probe = (x0: number, y0: number, degree: number) => {
    const x1 = clamp(Math.trunc(Math.cos(degree * DEG) * lineLength) + x0, 0, width - 1)
    const y1 = clamp(Math.trunc(Math.sin(degree * DEG) * lineLength) + y0, 0, height - 1)
    let sum = 0
    let n = 0
    bresenham(x0, y0, x1, y1, (x, y) => {
      sum += data[y * width + x]
      n++
      // Rounding down prefers longer lines when the brightness is about the same.
      if (Math.floor(sum / n) < best) {
        best = sum / n
        nextX = x
        nextY = y
      }
    })
  }

  const lightenLine = (x0: number, y0: number, x1: number, y1: number) => {
    const dx = Math.abs(x1 - x0)
    const dy = Math.abs(y1 - y0)
    const steep = dy > dx
    const major = Math.max(dx, dy)
    const span = Math.max(1, Math.round(major ? (brush * Math.hypot(dx, dy)) / major : brush))
    const first = -Math.floor((span - 1) / 2)
    bresenham(x0, y0, x1, y1, (x, y) => {
      for (let k = first; k < first + span; k++) {
        const px = steep ? x + k : x
        const py = steep ? y : y + k
        if (px < 0 || py < 0 || px >= width || py >= height) continue
        const at = py * width + px
        // May go past white: what one line covers too much, its neighbours get less. Cut off at
        // white, medium gray would need as many lines as black.
        data[at] += p.lighten
        const square = squareOf(px, py)
        darkness -= missing(square)
        squareSums[square] += p.lighten
        darkness += missing(square)
      }
    })
  }

  /**
   * Index of the lowest value, ignoring fractions. The search starts at a random place: from a
   * fixed one, evenly dark areas would always fill up from the same side.
   */
  const darkestOf = (values: ArrayLike<number>) => {
    const first = Math.floor(random() * values.length)
    let darkest = Infinity
    let at = first
    for (let n = 0, i = first; n < values.length; n++, i = i + 1 < values.length ? i + 1 : 0) {
      if (values[i] < darkest) {
        darkest = Math.floor(values[i])
        at = i
      }
    }
    return at
  }

  /** Mean brightness of the picture under a line */
  const toneOf = (x0: number, y0: number, x1: number, y1: number) => {
    let sum = 0
    let n = 0
    bresenham(x0, y0, x1, y1, (x, y) => {
      sum += picture[y * width + x]
      n++
    })
    return grayTone(sum / n)
  }

  /** Start of a stroke in the darkest square: its darkest pixel, or any pixel for "Quadrate" */
  const darkestSpot = () => {
    const square = darkestOf(squareSums.map((sum, i) => sum / squareAreas[i]))
    const left = (square % cols) * SQUARE_SIZE
    const top = Math.floor(square / cols) * SQUARE_SIZE
    const w = Math.min(SQUARE_SIZE, width - left)
    const h = Math.min(SQUARE_SIZE, height - top)
    const at = squares
      ? Math.floor(random() * w * h)
      : darkestOf(Array.from({ length: w * h }, (_, i) => data[(top + Math.floor(i / w)) * width + left + (i % w)]))
    return (top + Math.floor(at / w)) * width + left + (at % w)
  }

  /** The square around a point is already lighter than the rest of the picture on average */
  const finished = (x: number, y: number) => {
    const square = squareOf(x, y)
    return squareSums[square] / squareAreas[square] > 255 - darkness / data.length
  }

  let strokes = 0
  let lines = 0
  while (darkness > stopAt && lines < p.maxLines) {
    const at = darkestSpot()
    let x = at % width
    let y = (at - x) / width
    strokes++

    const points = [x, y]
    const tones: number[] = []
    let idle = 0
    for (let s = 0; s < p.strokeLength && darkness > stopAt; s++) {
      // Wandering on would take lines away from areas that are still too light on paper
      if (s > 0 && finished(x, y) && ++idle > MAX_IDLE) break
      let start: number
      let delta: number
      if (squares) {
        // Integer division as in the Processing original; this makes the square pattern.
        start = 36 + (Math.sin((Math.floor(x / 9) + 46) * DEG) + Math.cos((Math.floor(y / 26) + 26) * DEG)) / DEG
        delta = 360 / directions
      } else {
        start = -random() * 359 - 1
        delta = strokes < STROKES_TILL_FIRST_CHANGE ? 360 / directions : 180 + 7 / directions
      }
      best = Infinity
      for (let d = 0; d < directions; d++) probe(x, y, start + delta * d)
      lightenLine(x, y, nextX, nextY)
      if (nextX !== x || nextY !== y) {
        points.push(nextX, nextY)
        tones.push(toneOf(x, y, nextX, nextY))
        x = nextX
        y = nextY
        lines++
      }
    }
    const progress = Math.min(1, (startDarkness - darkness) / (startDarkness - stopAt))
    if (points.length > 2) yield { points, tone: tones, progress }
  }
}

export function bresenham(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  visit: (x: number, y: number) => void,
) {
  const dx = Math.abs(x1 - x0)
  const dy = Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1
  const sy = y0 < y1 ? 1 : -1
  let err = dx - dy
  for (;;) {
    visit(x0, y0)
    if (x0 === x1 && y0 === y1) return
    const e2 = 2 * err
    if (e2 > -dy) {
      err -= dy
      x0 += sx
    }
    if (e2 < dx) {
      err += dx
      y0 += sy
    }
  }
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

/** Small seeded random generator, so the same settings always give the same drawing. */
export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
