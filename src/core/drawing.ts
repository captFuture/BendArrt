/**
 * All pen-down line segments of a drawing in drawing order, in mm, origin in the center of the
 * paper, Y down (the same coordinates the G-code uses). A segment that does not start where the
 * previous one ended implies a pen lift and a travel move.
 */
export class Drawing {
  /** x1, y1, x2, y2 per segment */
  coords = new Float32Array(4 * 65536)
  /** Color (0xRRGGBB) per segment that decides the pen, when pens are chosen by color or brightness */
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

  /** Adds a polyline given as x, y, x, y, ... */
  addPolyline(points: ArrayLike<number>, tone: number | ArrayLike<number> = 0) {
    for (let i = 2; i + 1 < points.length; i += 2) {
      const t = typeof tone === 'number' ? tone : tone[i / 2 - 1]
      this.add(points[i - 2], points[i - 1], points[i], points[i + 1], t)
    }
  }
}

/**
 * How the pens are chosen:
 * - brightness: dark parts of the picture get the first pens, light parts the last ones; the
 *   weights set how wide the brightness range of each pen is
 * - color: the pen closest to the color of each line (SVG/DXF)
 */
export type PenMode = 'brightness' | 'color'

export function assignPens(
  drawing: Drawing,
  mode: PenMode,
  weights: number[],
  colors: string[],
  /** Share of the lines to keep, 0..1 */
  share = 1,
): Uint8Array {
  const count = Math.round(drawing.count * share)
  const pens = new Uint8Array(count)
  const cache = new Map<number, number>()
  let pick: (tone: number) => number
  if (mode === 'brightness') {
    const total = weights.reduce((sum, w) => sum + w, 0) || 1
    let cumulative = 0
    // Upper end of each pen's band on a 0..1 brightness scale
    const bands = weights.map((w) => (cumulative += w / total))
    pick = (tone) => {
      const b = luminance(tone) / 240
      const pen = bands.findIndex((limit) => b < limit)
      return pen < 0 ? weights.length - 1 : pen
    }
  } else {
    // Perceived color distance; HexaBotArt's weighting drew pure blue with the black pen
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
  for (let i = 0; i < count; i++) {
    const tone = drawing.tones[i]
    let pen = cache.get(tone)
    if (pen === undefined) cache.set(tone, (pen = pick(tone)))
    pens[i] = pen
  }
  if (mode === 'brightness') smoothRuns(drawing.coords, pens)
  return pens
}

/** Shortest run of one pen inside a connected line before it is given to the pen before it */
const MIN_RUN = 12

/**
 * Where the brightness hovers around the border between two pens, the pen would change every few
 * millimetres, and every change costs a pen lift. Short runs inside a connected line keep the pen
 * of the run before them.
 */
function smoothRuns(coords: Float32Array, pens: Uint8Array) {
  const connected = (i: number) => i > 0 && coords[i * 4] === coords[i * 4 - 2] && coords[i * 4 + 1] === coords[i * 4 - 1]
  let start = 0
  for (let i = 1; i <= pens.length; i++) {
    if (i < pens.length && pens[i] === pens[start] && connected(i)) continue
    const endsLine = i === pens.length || !connected(i)
    // The last run of a line may stay short; it ends with the line anyway
    if (i - start < MIN_RUN && connected(start) && !endsLine) pens.fill(pens[start - 1], start, i)
    start = i
  }
}

export function luminance(rgb: number): number {
  return 0.2126 * (rgb >> 16) + 0.7152 * ((rgb >> 8) & 255) + 0.0722 * (rgb & 255)
}

/** sRGB 0xRRGGBB to CIE L*a*b* (D65) */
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
