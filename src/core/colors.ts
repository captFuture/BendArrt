import { lab } from './drawing'
import { adjust, sharpen, type Gray, type Tone } from './image'
import { STABILO_PEN_68, type Pen } from './pens'

/** A picture that is reduced to the pen colors */
export interface ColorMatch {
  /** Pen number of each pixel */
  pens: Uint8Array
  /** Necessary ink of each pixel: 0 = full pen color, 255 = paper */
  gray: Gray
}

/** Color steps per channel. The app compares reduced colors with the pens to save time. */
const LEVELS = 32
/** Prevents a dark pen with few lines, if a pen with a lighter color is available. */
const THIN_INK = 400
/** Radius in pixels of the filter that removes small color spots */
const SPOT_RADIUS = 3
/** A pixel keeps its pen if this number of pixels near it have the same pen. A line of 2 pixels has 14. */
const SPOT_SIZE = 10

/** Neon colors look different on the screen, thus the app does not suggest them. */
const NORMAL_PENS = STABILO_PEN_68.filter((pen) => !pen.id.startsWith('68-0'))

type Rgb = [number, number, number]

const parse = (hex: string): Rgb => {
  const value = parseInt(hex.slice(1, 7), 16)
  return [value >> 16, (value >> 8) & 255, value & 255]
}
const pack = ([r, g, b]: Rgb) => (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)

/** The color of white paper with a share of ink from this pen */
export const inkColor = (pen: Rgb, ink: number): Rgb => [
  255 - (255 - pen[0]) * ink,
  255 - (255 - pen[1]) * ink,
  255 - (255 - pen[2]) * ink,
]

/** Returns a function that gives the error of a color. Fewer lines can make a pen color lighter. */
function penError(pen: Rgb): (color: [number, number, number]) => number {
  const inks = Array.from({ length: 10 }, (_, i) => {
    const ink = (i + 1) / 10
    return { lab: lab(pack(inkColor(pen, ink))), thin: THIN_INK * (1 - ink) ** 2 }
  })
  return ([l, a, b]) => {
    // CIE94. Humans see smaller differences between strong colors.
    const chroma = Math.hypot(a, b)
    const chromaScale = 1 + 0.045 * chroma
    const hueScale = 1 + 0.015 * chroma
    let best = Infinity
    for (const { lab: [pl, pa, pb], thin } of inks) {
      const dc = Math.hypot(pa, pb) - chroma
      const dh2 = Math.max(0, (pa - a) ** 2 + (pb - b) ** 2 - dc * dc)
      best = Math.min(best, (pl - l) ** 2 + (dc / chromaScale) ** 2 + dh2 / hueScale ** 2 + thin)
    }
    return best
  }
}

const levelOf = (r: number, g: number, b: number) =>
  (Math.floor((r * LEVELS) / 256) * LEVELS + Math.floor((g * LEVELS) / 256)) * LEVELS + Math.floor((b * LEVELS) / 256)
const levelColor = (level: number): Rgb => {
  const middle = (v: number) => (v * 255) / (LEVELS - 1)
  return [middle(Math.floor(level / LEVELS ** 2)), middle(Math.floor(level / LEVELS) % LEVELS), middle(level % LEVELS)]
}

/** Finds the pens that show the picture best, from dark to light. A small picture is sufficient. */
export function choosePens(rgba: Uint8ClampedArray, tone: Tone, count: number): Pen[] {
  const candidates = NORMAL_PENS
  const pixels = adjust(rgba, tone)
  const amounts = new Map<number, number>()
  for (let i = 0; i < pixels.length; i += 4) {
    const level = levelOf(pixels[i], pixels[i + 1], pixels[i + 2])
    amounts.set(level, (amounts.get(level) ?? 0) + 1)
  }
  const colors = [...amounts].map(([level, amount]) => {
    const color = lab(pack(levelColor(level)))
    const chroma = Math.hypot(color[1], color[2])
    // Near white needs no pen. Small areas with strong colors are important.
    return { color, weight: ((amount * Math.hypot(100 - color[0], chroma)) / 100) * (1 + chroma / 25) }
  })
  const errors = candidates.map((pen) => {
    const error = penError(parse(pen.color))
    return Float64Array.from(colors, ({ color, weight }) => error(color) * weight)
  })
  const total = (chosen: number[]) => {
    let sum = 0
    for (let c = 0; c < colors.length; c++) {
      let best = Infinity
      for (const pen of chosen) if (errors[pen][c] < best) best = errors[pen][c]
      sum += best
    }
    return sum
  }
  const bestAt = (chosen: number[], place: number) => {
    let best = chosen
    let bestTotal = chosen.length > place ? total(chosen) : Infinity
    for (let pen = 0; pen < candidates.length; pen++) {
      if (chosen.includes(pen)) continue
      const next = chosen.slice()
      next[place] = pen
      const sum = total(next)
      if (sum < bestTotal) {
        best = next
        bestTotal = sum
      }
    }
    return best
  }

  let chosen: number[] = []
  for (let place = 0; place < count; place++) chosen = bestAt(chosen, place)
  // A pen from an early step can become unnecessary. Examine each place again.
  for (let round = 0; round < 3; round++) {
    const before = chosen.join()
    for (let place = 0; place < count; place++) chosen = bestAt(chosen, place)
    if (chosen.join() === before) break
  }
  const lightness = (pen: Pen) => lab(pack(parse(pen.color)))[0]
  return chosen.map((pen) => candidates[pen]).sort((a, b) => lightness(a) - lightness(b))
}

/** Finds a new pen for the largest step in lightness. `at` is its position in the list. */
export function suggestPen(pens: Pen[]): { pen: Pen; at: number } {
  const labOf = (pen: Pen) => lab(pack(parse(pen.color)))
  const unused = NORMAL_PENS.filter((pen) => !pens.some((used) => used.id === pen.id))
  const sorted = pens.map((pen, i) => ({ color: labOf(pen), at: i + 1 })).sort((a, b) => a.color[0] - b.color[0])
  const steps = sorted.map(({ color, at }, i) => {
    // The white paper follows the lightest pen.
    const next = sorted[i + 1]?.color ?? [100, color[1] / 2, color[2] / 2]
    return { color, next, at }
  })
  steps.sort((a, b) => b.next[0] - b.color[0] - (a.next[0] - a.color[0]))
  for (const { color, next, at } of steps) {
    const middle = color.map((value, i) => (value + next[i]) / 2)
    const quarter = (next[0] - color[0]) / 4
    const error = (pen: Pen) => Math.hypot(...labOf(pen).map((value, i) => value - middle[i]))
    const between = unused.filter((pen) => Math.abs(labOf(pen)[0] - middle[0]) <= quarter)
    if (between.length) return { pen: between.reduce((a, b) => (error(b) < error(a) ? b : a)), at }
  }
  return { pen: unused[0], at: pens.length }
}

/** Gives each pixel a pen and calculates how much ink it needs. */
export function matchColors(rgba: Uint8ClampedArray, width: number, height: number, tone: Tone, penColors: string[]): ColorMatch {
  const pixels = adjust(rgba, tone)
  const colors = penColors.map(parse)
  const errors = colors.map(penError)
  const known = new Int16Array(LEVELS ** 3).fill(-1)
  const pens = new Uint8Array(width * height)
  for (let i = 0; i < pens.length; i++) {
    const level = levelOf(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2])
    if (known[level] < 0) {
      const color = lab(pack(levelColor(level)))
      const penErrors = errors.map((error) => error(color))
      known[level] = penErrors.indexOf(Math.min(...penErrors))
    }
    pens[i] = known[level]
  }

  /** Share of ink that brings the pen color nearest to the pixel */
  const inkOf = (i: number, pen: number) => {
    const [r, g, b] = colors[pen]
    const dr = 255 - r
    const dg = 255 - g
    const db = 255 - b
    const dot = (255 - pixels[i * 4]) * dr + (255 - pixels[i * 4 + 1]) * dg + (255 - pixels[i * 4 + 2]) * db
    return Math.min(1, dot / Math.max(1, dr * dr + dg * dg + db * db))
  }
  removeSpots(pens, width, height, colors.length, inkOf)

  const data = Float32Array.from(pens, (pen, i) => 255 * (1 - inkOf(i, pen)))
  const gray = { data, width, height }
  return { pens, gray: tone.sharpen ? sharpen(gray) : gray }
}

/**
 * Gives the pixels of small spots the most frequent pen near them.
 * Pixels with much ink have more influence. Thin outlines stay.
 */
function removeSpots(
  pens: Uint8Array,
  width: number,
  height: number,
  count: number,
  inkOf: (i: number, pen: number) => number,
) {
  const bestVotes = new Float32Array(pens.length).fill(-1)
  const before = pens.slice()
  const ink = Float32Array.from(before, (pen, i) => 0.05 + inkOf(i, pen))
  const same = sameNear(before, width, height, count)
  for (let pen = 0; pen < count; pen++) {
    sumNear(width, height, (i) => (before[i] === pen ? ink[i] : 0), (i, votes) => {
      if (same[i] < SPOT_SIZE && votes > bestVotes[i] + 0.001) {
        bestVotes[i] = votes
        pens[i] = pen
      }
    })
  }
}

/** Counts the pixels near each pixel that have the same pen. */
function sameNear(pens: Uint8Array, width: number, height: number, count: number): Uint8Array {
  const same = new Uint8Array(pens.length)
  for (let pen = 0; pen < count; pen++) {
    sumNear(width, height, (i) => (pens[i] === pen ? 1 : 0), (i, sum) => {
      if (pens[i] === pen) same[i] = Math.round(sum)
    })
  }
  return same
}

/** Calculates the sum of the values in the square around each pixel. */
function sumNear(width: number, height: number, value: (i: number) => number, result: (i: number, sum: number) => void) {
  const r = SPOT_RADIUS
  const rows = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const row = y * width
    let sum = 0
    for (let x = 0; x < Math.min(r, width); x++) sum += value(row + x)
    for (let x = 0; x < width; x++) {
      if (x + r < width) sum += value(row + x + r)
      if (x - r > 0) sum -= value(row + x - r - 1)
      rows[row + x] = sum
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0
    for (let y = 0; y < Math.min(r, height); y++) sum += rows[y * width + x]
    for (let y = 0; y < height; y++) {
      if (y + r < height) sum += rows[(y + r) * width + x]
      if (y - r > 0) sum -= rows[(y - r - 1) * width + x]
      result(y * width + x, sum)
    }
  }
}

/** Shows the reduced picture as RGBA. */
export function matchPreview({ pens, gray }: ColorMatch, penColors: string[]): Uint8ClampedArray {
  const colors = penColors.map(parse)
  const rgba = new Uint8ClampedArray(pens.length * 4)
  for (let i = 0; i < pens.length; i++) {
    const color = inkColor(colors[pens[i]], 1 - gray.data[i] / 255)
    rgba.set(color, i * 4)
    rgba[i * 4 + 3] = 255
  }
  return rgba
}
