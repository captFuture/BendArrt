import { describe, expect, it } from 'vitest'
import { choosePens, matchColors, suggestPen } from '../src/core/colors'
import { lab } from '../src/core/drawing'
import { findPen } from '../src/core/pens'
import { squiggles } from '../src/core/squiggle'

const W = 120
const H = 120
const tone = { brightness: 0, contrast: 0, sharpen: false }
// Columns: red, blue, yellow, white
const COLUMNS = [[220, 20, 30], [20, 80, 170], [255, 205, 10], [255, 255, 255]]
const picture = () => {
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255)
  for (let i = 0; i < W * H; i++) rgba.set(COLUMNS[Math.floor((i % W) / 30)], i * 4)
  return rgba
}

describe('picture colors', () => {
  it('finds similar pens, from dark to light', () => {
    const names = choosePens(picture(), tone, 3).map((pen) => pen.name)
    expect(names[0]).toMatch(/blue|ultramarine/)
    expect(names[1]).toMatch(/red|carmine/)
    expect(names[2]).toBe('yellow')
  })

  it('suggests pens up to 12, all different, from dark to light', () => {
    const pens = [findPen('68-46')!]
    while (pens.length < 12) {
      const { pen, at } = suggestPen(pens)
      pens.splice(at, 0, pen)
    }
    expect(new Set(pens.map((pen) => pen.id)).size).toBe(12)
    const lightness = pens.map((pen) => lab(parseInt(pen.color.slice(1), 16))[0])
    expect(lightness).toEqual([...lightness].sort((a, b) => a - b))
  })

  it('gives each area one pen and leaves white empty', () => {
    const { pens, gray } = matchColors(picture(), W, H, tone, ['#385095', '#e3000f', '#ffcc00'])
    const at = (x: number) => [pens[60 * W + x], Math.round(gray.data[60 * W + x])]
    expect([at(15)[0], at(45)[0], at(75)[0]]).toEqual([1, 0, 2])
    expect(at(15)[1]).toBeLessThan(60)
    expect(at(105)[1]).toBe(255)
  })

  it('removes small spots but keeps thin dark lines', () => {
    const rgba = picture()
    rgba.set([20, 80, 170], (60 * W + 15) * 4)
    for (let y = 0; y < H; y++) for (const x of [74, 75]) rgba.set([0, 0, 0], (y * W + x) * 4)
    const { pens } = matchColors(rgba, W, H, tone, ['#000000', '#385095', '#e3000f', '#ffcc00'])
    expect(pens[60 * W + 15]).toBe(2)
    expect(pens[60 * W + 75]).toBe(0)
  })

  it.each(['original', 'squares'] as const)('keeps the lines of "%s" in their area', (variant) => {
    const { pens, gray } = matchColors(picture(), W, H, tone, ['#385095', '#e3000f', '#ffcc00'])
    const strokes = [...squiggles(gray, {
      variant, pxPerMm: 2, penWidthMm: 1, lineLengthMm: 15, lighten: 130, coverage: 0.9,
      strokeLength: 500, seed: 3, maxLines: 100000, region: { pens, pen: 0, color: 0x385095 },
    })]
    const x = strokes.flatMap((s) => s.points.filter((_, i) => i % 2 === 0))
    expect(x.length).toBeGreaterThan(50)
    expect(Math.min(...x)).toBeGreaterThanOrEqual(30)
    expect(Math.max(...x)).toBeLessThan(60)
    expect(new Set(strokes.flatMap((s) => s.tone))).toEqual(new Set([0x385095]))
  })
})
