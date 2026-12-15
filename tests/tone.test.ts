import { describe, expect, it } from 'vitest'
import { assignPens, Drawing } from '../src/core/drawing'
import { squiggles } from '../src/core/squiggle'

const W = 200
const H = 300
const gray = (at: (x: number, y: number) => number) => ({
  data: Float32Array.from({ length: W * H }, (_, i) => at(i % W, Math.floor(i / W))),
  width: W,
  height: H,
})

function draw(variant: 'original' | 'squares', at: (x: number, y: number) => number) {
  const drawing = new Drawing()
  const params = {
    variant, pxPerMm: 2, penWidthMm: 1, lineLengthMm: 15, lighten: 180,
    coverage: 0.9, strokeLength: 50, seed: 3, maxLines: 100000,
  }
  for (const s of squiggles(gray(at), params)) drawing.addPolyline(s.points, s.tone)
  const pens = assignPens(drawing, 'brightness', [1, 1, 1], [])
  return Array.from(pens, (pen, i) => {
    const [x1, y1, x2, y2] = drawing.coords.subarray(i * 4)
    return { pen, x: (x1 + x2) / 2, y: (y1 + y2) / 2, length: Math.hypot(x2 - x1, y2 - y1) }
  })
}
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length
const total = (lines: { length: number }[]) => lines.reduce((sum, l) => sum + l.length, 0)

describe.each(['original', 'squares'] as const)('brightness in "%s"', (variant) => {
  it('uses one pen for an evenly dark picture', () => {
    expect(new Set(draw(variant, () => 30).map((l) => l.pen))).toEqual(new Set([0]))
  })

  it('does not fill dark areas from one side to the other', () => {
    const lines = draw(variant, () => 0)
    const half = lines.length / 2
    const drift = mean(lines.slice(0, half).map((l) => l.y)) - mean(lines.slice(half).map((l) => l.y))
    expect(Math.abs(drift)).toBeLessThan(H / 8)
  })

  // The dark area is at the top. The old method gave the dark pen to the bottom.
  it('draws dark areas with darker pens and denser lines', () => {
    const lines = draw(variant, (_, y) => (y < 100 ? 20 : y < 200 ? 120 : 210))
    const bands = [0, 1, 2].map((b) => lines.filter((l) => l.y > b * 100 + 10 && l.y < b * 100 + 90))
    bands.forEach((band, pen) => {
      if (band.length) expect(total(band.filter((l) => l.pen === pen)) / total(band)).toBeGreaterThan(0.85)
    })
    expect(total(bands[0])).toBeGreaterThan(total(bands[1]) * 1.2)
    expect(total(bands[1])).toBeGreaterThan(total(bands[2]) * 1.2)
  })
})
