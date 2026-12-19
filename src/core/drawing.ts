/**
 * The pen-down lines of a drawing, in drawing order.
 * Units are mm. The origin is the center of the paper. Y points down.
 * If a line does not start at the end of the previous line, the pen lifts.
 */
export class Drawing {
  /** x1, y1, x2, y2 of each line */
  coords = new Float32Array(4 * 65536)
  /** Color (0xRRGGBB) of each line. It selects the pen. */
  tones = new Uint32Array(65536)
  count = 0

  add(x1: number, y1: number, x2: number, y2: number, tone = 0) {
    if (this.count >= this.tones.length) {
      const coords = new Float32Array(this.coords.length * 2)
      coords.set(this.coords)
      this.coords = coords
      const tones = new Uint32Array(this.tones.length * 2)
      tones.set(this.tones)
      this.tones = tones
    }
    const at = this.count * 4
    this.coords[at] = x1
    this.coords[at + 1] = y1
    this.coords[at + 2] = x2
    this.coords[at + 3] = y2
    this.tones[this.count] = tone
    this.count++
  }

  /** Points are x, y, x, y, ... */
  addPolyline(points: ArrayLike<number>, tone: number | ArrayLike<number> = 0) {
    for (let i = 2; i + 1 < points.length; i += 2) {
      const t = typeof tone === 'number' ? tone : tone[i / 2 - 1]
      this.add(points[i - 2], points[i - 1], points[i], points[i + 1], t)
    }
  }
}

/**
 * How the app selects the pens:
 * - brightness: The first pen draws the darkest parts. The weights set the range of each pen.
 * - color: Each line gets the pen with the most similar color (SVG and DXF).
 */
export type PenMode = 'brightness' | 'color'

export function assignPens(
  drawing: Drawing,
  mode: PenMode,
  weights: number[],
  colors: string[],
  /** Share of the lines to keep, 0..1 */
  share = 1,
  /** The lines before `from` keep pen 0. The caller sets their pens. */
  from = 0,
): Uint8Array {
  const count = from + Math.round((drawing.count - from) * share)
  const pens = new Uint8Array(count)
  const cache = new Map<number, number>()
  let pick: (tone: number) => number
  if (mode === 'brightness') {
    const total = weights.reduce((sum, w) => sum + w, 0) || 1
    let cumulative = 0
    // Upper limit of each pen on a brightness scale of 0..1
    const bands = weights.map((w) => (cumulative += w / total))
    pick = (tone) => {
      const b = luminance(tone) / 240
      const pen = bands.findIndex((limit) => b < limit)
      return pen < 0 ? weights.length - 1 : pen
    }
  } else {
    // Lab distance agrees with human vision. RGB distance selects black for pure blue.
    const labs = colors.map((c) => lab(parseInt(c.slice(1, 7), 16)))
    pick = (tone) => {
      const [l, a, b] = lab(tone)
      let best = 0
      let bestDistance = Infinity
      labs.forEach(([pl, pa, pb], i) => {
        const d = (pl - l) ** 2 + (pa - a) ** 2 + (pb - b) ** 2
        if (d < bestDistance) {
          bestDistance = d
          best = i
        }
      })
      return best
    }
  }
  for (let i = from; i < count; i++) {
    const tone = drawing.tones[i]
    let pen = cache.get(tone)
    if (pen === undefined) cache.set(tone, (pen = pick(tone)))
    pens[i] = pen
  }
  if (mode === 'brightness') smoothRuns(drawing.coords.subarray(from * 4), pens.subarray(from))
  return pens
}

/** Minimum number of connected lines for one pen */
const MIN_RUN = 12

/**
 * Gives short runs to the previous pen.
 * Without this, the pen changes frequently at a brightness limit. Each change causes a pen lift.
 */
function smoothRuns(coords: Float32Array, pens: Uint8Array) {
  const connected = (i: number) => i > 0 && coords[i * 4] === coords[i * 4 - 2] && coords[i * 4 + 1] === coords[i * 4 - 1]
  let start = 0
  for (let i = 1; i <= pens.length; i++) {
    if (i < pens.length && pens[i] === pens[start] && connected(i)) continue
    const endsLine = i === pens.length || !connected(i)
    // The last run can be short, because the pen lifts there.
    if (i - start < MIN_RUN && connected(start) && !endsLine) pens.fill(pens[start - 1], start, i)
    start = i
  }
}

export function luminance(rgb: number): number {
  return 0.2126 * (rgb >> 16) + 0.7152 * ((rgb >> 8) & 255) + 0.0722 * (rgb & 255)
}

/** Converts sRGB 0xRRGGBB to CIE L*a*b* (D65). */
export function lab(rgb: number): [number, number, number] {
  const lin = (c: number) => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  const r = lin(rgb >> 16)
  const g = lin((rgb >> 8) & 255)
  const b = lin(rgb & 255)
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047)
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b)
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

export const grayTone = (v: number) => {
  const g = Math.max(0, Math.min(255, Math.round(v)))
  return (g << 16) | (g << 8) | g
}
