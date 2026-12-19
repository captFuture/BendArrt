import { flattenPath } from './svgPath'

/**
 * Text with single-stroke fonts. The pen draws each stroke one time.
 * Font units: 1000 per em, y points up, the baseline is 0.
 */
export interface Glyph {
  advance: number
  /** Polylines: x, y, x, y, ... */
  strokes: number[][]
}

export interface Font {
  glyphs: Map<string, Glyph>
  /** Height of the capital letters (H) */
  capHeight: number
  missing: number
}

export type Align = 'left' | 'center' | 'right'

/** A text on the paper. Positions are in mm from the center of the paper. Y points down. */
export interface TextLayer {
  text: string
  font: string
  /** Height of the capital letters in mm */
  size: number
  align: Align
  /** Distance between the baselines, as a multiple of the letter height */
  lineSpacing: number
  /** Center of the text */
  x: number
  y: number
  /** Index of the pen in the pen list */
  pen: number
  /** The picture stays out of the space around the text. */
  keepFree: boolean
  /** Width of the free space in mm */
  space: number
}

export interface Box {
  x1: number
  y1: number
  x2: number
  y2: number
}

/** Reads an SVG font (`<font>` with `<glyph unicode d>`). */
export function parseSvgFont(svg: string): Font {
  const attribute = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
  const missing = Number(attribute(svg.match(/<font\s[^>]*>/)?.[0] ?? '', 'horiz-adv-x') ?? 500)
  const glyphs = new Map<string, Glyph>()
  for (const [tag] of svg.matchAll(/<glyph\s[^>]*>/g)) {
    const unicode = attribute(tag, 'unicode')
    if (unicode === undefined) continue
    const char = decodeEntities(unicode)
    if ([...char].length !== 1) continue
    const d = attribute(tag, 'd')
    const strokes = d ? flattenPath(d, 4).map(({ points, closed }) => (closed ? close(points) : points)) : []
    glyphs.set(char, { advance: Number(attribute(tag, 'horiz-adv-x') ?? missing), strokes })
  }
  const font = { glyphs, capHeight: 0, missing }
  font.capHeight = top(glyphs.get('H') ?? glyphs.get('X')) || 500
  addAccents(font)
  return font
}

function close(points: number[]): number[] {
  const n = points.length
  return points[n - 2] === points[0] && points[n - 1] === points[1] ? points : [...points, points[0], points[1]]
}

function decodeEntities(text: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, code: string) => {
    if (code[0] !== '#') return named[code] ?? all
    return String.fromCodePoint(code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1)))
  })
}

const top = (glyph?: Glyph) => Math.max(0, ...(glyph?.strokes.flatMap((s) => s.filter((_, i) => i % 2 === 1)) ?? []))

/** Accented letters for each accent */
const ACCENTED: Record<string, string> = {
  diaeresis: 'äÄöÖüÜëËïÏÿ',
  acute: 'áÁéÉíÍóÓúÚ',
  grave: 'àÀèÈìÌòÒùÙ',
  circumflex: 'âÂêÊîÎôÔûÛ',
}

/** The fonts have no accents. Makes them from the base letter and a mark above it. */
function addAccents(font: Font) {
  for (const [accent, letters] of Object.entries(ACCENTED)) {
    for (const letter of letters) {
      if (font.glyphs.has(letter)) continue
      const base = font.glyphs.get(letter.normalize('NFD')[0])
      if (!base) continue
      const height = top(base)
      // Slanted letters: the mark goes above the top part of the letter.
      const xs = base.strokes.flatMap((s) => s.filter((_, i) => i % 2 === 0 && s[i + 1] > height * 0.6))
      const cx = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : base.advance / 2
      const y = height + 90
      font.glyphs.set(letter, { advance: base.advance, strokes: [...base.strokes, ...mark(accent, cx, y)] })
    }
  }
}

function mark(accent: string, cx: number, y: number): number[][] {
  switch (accent) {
    case 'diaeresis':
      return [dot(cx - 70, y + 20), dot(cx + 70, y + 20)]
    case 'acute':
      return [[cx - 35, y, cx + 45, y + 110]]
    case 'grave':
      return [[cx + 35, y, cx - 45, y + 110]]
    default:
      return [[cx - 70, y, cx, y + 90, cx + 70, y]]
  }
}

/** A small circle. A dot with zero length is not visible on the paper. */
function dot(cx: number, cy: number, r = 22): number[] {
  const points: number[] = []
  for (let i = 0; i <= 8; i++) points.push(cx + r * Math.cos((i * Math.PI) / 4), cy + r * Math.sin((i * Math.PI) / 4))
  return points
}

/** Characters that the fonts do not have */
const REPLACE: Record<string, string> = {
  ß: 'ss',
  ẞ: 'SS',
  '„': '"',
  '“': '"',
  '”': '"',
  '‚': "'",
  '‘': "'",
  '’': "'",
  '–': '-',
  '—': '-',
  '…': '...',
  ' ': ' ',
}

export interface TextLayout {
  /** Polylines in mm: x, y, x, y, ... */
  lines: number[][]
  /** One box around the ink of each text line */
  boxes: Box[]
  /** Box around all text lines, from the letter widths */
  bounds: Box
}

export function layoutText(font: Font, layer: TextLayer): TextLayout {
  const s = layer.size / font.capHeight
  const pitch = layer.size * layer.lineSpacing
  const rows = layer.text
    .replace(/\r/g, '')
    .split('\n')
    .map((row) => [...row.replace(/[^\n]/g, (c) => (font.glyphs.has(c) ? c : (REPLACE[c] ?? c)))])
  const advance = (c: string) => (font.glyphs.get(c)?.advance ?? font.missing) * s
  const widths = rows.map((row) => row.reduce((sum, c) => sum + advance(c), 0))
  const width = Math.max(0, ...widths)
  const height = layer.size + (rows.length - 1) * pitch
  const left = layer.x - width / 2
  const topY = layer.y - height / 2
  const lines: number[][] = []
  const boxes: Box[] = []
  rows.forEach((row, r) => {
    const shift = layer.align === 'left' ? 0 : layer.align === 'right' ? width - widths[r] : (width - widths[r]) / 2
    let x = left + shift
    const baseline = topY + layer.size + r * pitch
    const box = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity }
    for (const c of row) {
      for (const stroke of font.glyphs.get(c)?.strokes ?? []) {
        const line = stroke.map((v, i) => (i % 2 === 0 ? x + v * s : baseline - v * s))
        for (let i = 0; i < line.length; i += 2) {
          box.x1 = Math.min(box.x1, line[i])
          box.x2 = Math.max(box.x2, line[i])
          box.y1 = Math.min(box.y1, line[i + 1])
          box.y2 = Math.max(box.y2, line[i + 1])
        }
        if (line.length >= 4) lines.push(line)
      }
      x += advance(c)
    }
    if (box.x1 <= box.x2) boxes.push(box)
  })
  return { lines, boxes, bounds: { x1: left, y1: topY, x2: left + width, y2: topY + height } }
}

export const grow = (box: Box, by: number): Box => ({ x1: box.x1 - by, y1: box.y1 - by, x2: box.x2 + by, y2: box.y2 + by })

/** Calls `out` for each part of the line outside of all boxes. */
export function clipOutside(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  boxes: Box[],
  out: (x1: number, y1: number, x2: number, y2: number) => void,
) {
  // Parts of the line as parameter ranges 0..1
  let parts: [number, number][] = [[0, 1]]
  const dx = x2 - x1
  const dy = y2 - y1
  for (const b of boxes) {
    if (Math.max(x1, x2) < b.x1 || Math.min(x1, x2) > b.x2 || Math.max(y1, y2) < b.y1 || Math.min(y1, y2) > b.y2) continue
    // Liang-Barsky: the range of the line inside the box
    let enter = 0
    let leave = 1
    const edges: [number, number][] = [[-dx, x1 - b.x1], [dx, b.x2 - x1], [-dy, y1 - b.y1], [dy, b.y2 - y1]]
    for (const [p, q] of edges) {
      if (p === 0) {
        if (q < 0) leave = -1
      } else if (p < 0) enter = Math.max(enter, q / p)
      else leave = Math.min(leave, q / p)
    }
    if (enter >= leave) continue
    parts = parts.flatMap(([a, z]): [number, number][] => {
      if (leave <= a || enter >= z) return [[a, z]]
      const kept: [number, number][] = []
      if (enter > a) kept.push([a, enter])
      if (leave < z) kept.push([leave, z])
      return kept
    })
    if (!parts.length) return
  }
  for (const [a, z] of parts) {
    if (z - a < 1e-6) continue
    out(x1 + dx * a, y1 + dy * a, x1 + dx * z, y1 + dy * z)
  }
}
