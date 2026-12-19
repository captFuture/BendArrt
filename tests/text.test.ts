import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { clipOutside, layoutText, parseSvgFont, type TextLayer } from '../src/core/text'
import { FONTS } from '../src/fonts'

const font = (file: string) => parseSvgFont(readFileSync(`src/fonts/${file}.svg`, 'utf8'))
const layer = (change: Partial<TextLayer> = {}): TextLayer => ({
  text: 'Hi',
  font: 'script',
  size: 20,
  align: 'center',
  lineSpacing: 1.8,
  x: 0,
  y: 0,
  pen: 0,
  keepFree: false,
  space: 5,
  ...change,
})

describe('text', () => {
  it('reads all fonts of the app', () => {
    for (const { file } of FONTS) {
      const f = font(file)
      expect(f.glyphs.size, file).toBeGreaterThan(90)
      expect(f.capHeight, file).toBeGreaterThan(300)
      for (const letter of 'AaÄäÖöÜüß') expect(f.glyphs.get(letter)?.strokes.length, `${file} ${letter}`).toBeGreaterThan(0)
    }
  })

  it('makes the capital letters as high as the size', () => {
    const { boxes } = layoutText(font('HersheySans1'), layer({ text: 'H', size: 30 }))
    expect(boxes[0].y2 - boxes[0].y1).toBeCloseTo(30, 0)
  })

  it('puts umlauts above the letter and replaces ß', () => {
    const sans = font('HersheySans1')
    const plain = layoutText(sans, layer({ text: 'u' }))
    const umlaut = layoutText(sans, layer({ text: 'ü' }))
    expect(umlaut.lines.length).toBe(plain.lines.length + 2)
    expect(umlaut.boxes[0].y1).toBeLessThan(plain.boxes[0].y1)
    // A font without ß writes ss.
    const noSharpS = { ...sans, glyphs: new Map([...sans.glyphs].filter(([c]) => c !== 'ß')) }
    expect(layoutText(noSharpS, layer({ text: 'Grüße' })).bounds).toEqual(layoutText(sans, layer({ text: 'Grüsse' })).bounds)
  })

  it('aligns and centers the lines', () => {
    const sans = font('HersheySans1')
    const text = 'Lieber Max\nalles Gute'
    const center = layoutText(sans, layer({ text, x: 10, y: -5 }))
    const middle = (b: { x1: number; x2: number }) => (b.x1 + b.x2) / 2
    expect(middle(center.bounds)).toBeCloseTo(10)
    expect((center.bounds.y1 + center.bounds.y2) / 2).toBeCloseTo(-5)
    expect(center.boxes).toHaveLength(2)
    const left = layoutText(sans, layer({ text, align: 'left' }))
    expect(Math.abs(left.boxes[0].x1 - left.boxes[1].x1)).toBeLessThan(3)
    const right = layoutText(sans, layer({ text, align: 'right' }))
    expect(Math.abs(right.boxes[0].x2 - right.boxes[1].x2)).toBeLessThan(3)
    const wide = layoutText(sans, layer({ text, lineSpacing: 3 }))
    expect(wide.boxes[1].y1 - wide.boxes[0].y1).toBeGreaterThan(center.boxes[1].y1 - center.boxes[0].y1)
  })

  it('removes the parts of a line inside the boxes', () => {
    const parts: number[][] = []
    const boxes = [{ x1: 2, y1: -1, x2: 4, y2: 1 }, { x1: 6, y1: -1, x2: 7, y2: 1 }]
    clipOutside(0, 0, 10, 0, boxes, (...p) => parts.push(p))
    expect(parts).toEqual([[0, 0, 2, 0], [4, 0, 6, 0], [7, 0, 10, 0]])
    parts.length = 0
    clipOutside(2.5, 0, 3.5, 0, boxes, (...p) => parts.push(p))
    expect(parts).toEqual([])
    clipOutside(0, 5, 10, 5, boxes, (...p) => parts.push(p))
    expect(parts).toEqual([[0, 5, 10, 5]])
  })
})
