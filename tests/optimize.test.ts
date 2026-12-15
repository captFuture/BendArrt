import { describe, expect, it } from 'vitest'
import { Drawing } from '../src/core/drawing'
import { writeGcode } from '../src/core/gcode'
import { mulberry32 } from '../src/core/squiggle'
import { optimizePath } from '../src/core/optimize'
import { findPen } from '../src/core/pens'
import { layoutVector } from '../src/core/vector'

const options = { join: 1, startX: 0, startY: 0 }
const gcode = { paperWidth: 500, paperHeight: 700, travelFeed: 3000, drawFeed: 1500, border: false }
const pens = [findPen('68-46')!, findPen('68-95')!]
const keys = (coords: ArrayLike<number>, p: Uint8Array) =>
  [...p].map((pen, i) => {
    const [a, b, c, d] = [0, 1, 2, 3].map((k) => coords[i * 4 + k])
    return pen + ':' + (a < c || (a === c && b < d) ? [a, b, c, d] : [c, d, a, b]).join()
  })

describe('path optimization', () => {
  it('keeps every line and its pen, and travels much less', () => {
    const random = mulberry32(1)
    const drawing = new Drawing()
    for (let i = 0; i < 3000; i++) {
      const x = random() * 480 - 240
      const y = random() * 680 - 340
      drawing.addPolyline([x, y, x + 2, y + 1, x + 3, y - 4])
    }
    const segmentPens = Uint8Array.from({ length: drawing.count }, (_, i) => (i >> 1) % 2)
    const result = optimizePath(drawing.coords, segmentPens, { ...options, join: 0 })
    expect(keys(result.coords, result.pens).sort()).toEqual(keys(drawing.coords, segmentPens).sort())
    const before = writeGcode(drawing.coords, segmentPens, pens, gcode).stats
    const after = writeGcode(result.coords, result.pens, pens, gcode).stats
    expect(after.penLifts).toBeLessThanOrEqual(before.penLifts)
    expect(after.travelMm).toBeLessThan(before.travelMm / 20)
  })

  it('draws across gaps of up to one pen width, but never joins dots', () => {
    const lines = Float32Array.from([0, 0, 10, 0, 20, 0.8, 10, 0.8, 30, 5, 40, 5])
    const result = optimizePath(lines, new Uint8Array(3), options)
    // 10,0 -> 10,0.8 joined and the second line turned around, then a real gap
    expect([...result.coords].map((v) => +v.toFixed(2))).toEqual([0, 0, 10, 0, 10, 0, 10, 0.8, 10, 0.8, 20, 0.8, 30, 5, 40, 5])
    const dots = Float32Array.from([0, 0, 0.05, 0, 0.8, 0, 0.85, 0])
    expect(optimizePath(dots, new Uint8Array(2), options).pens).toHaveLength(2)
  })

  it('handles nothing, one line and many lines at the same point', () => {
    expect(optimizePath([], new Uint8Array(0), options).pens).toHaveLength(0)
    expect(optimizePath([5, 5, 5, 5], new Uint8Array(1), options).pens).toHaveLength(1)
    const same = Array.from({ length: 50 }, () => [1, 1, 9, 9]).flat()
    expect(optimizePath(same, new Uint8Array(50), options).pens).toHaveLength(50)
  })

  it('stays fast with 100000 separate lines', () => {
    const random = mulberry32(2)
    const coords = Float32Array.from({ length: 400_000 }, () => random() * 500 - 250)
    const start = performance.now()
    optimizePath(coords, new Uint8Array(100_000), options)
    expect(performance.now() - start).toBeLessThan(3000)
  })
})

describe('hatching', () => {
  it('does not cross a hole when lines are joined', () => {
    const box = (r: number) => [-r, -r, r, -r, r, r, -r, r, -r, -r]
    const { drawing } = layoutVector(
      { shapes: [{ paths: [box(20), box(10)], stroke: null, fill: 0x707070, evenOdd: true }], mmPerUnit: 1, skipped: [] },
      { width: 100, height: 100, originalSize: true, rotation: 0, fill: true, hatchAngle: 30, penWidth: 1 },
    )
    let lifts = 0
    for (let i = 8; i < drawing.count; i++) {
      const [x1, y1, x2, y2] = drawing.coords.slice(i * 4, i * 4 + 4)
      for (const t of [0.25, 0.5, 0.75]) {
        const x = x1 + (x2 - x1) * t
        const y = y1 + (y2 - y1) * t
        // At most half a pen width over the edge, where the outline is
        expect(Math.max(Math.abs(x), Math.abs(y))).toBeGreaterThan(9.4)
      }
      if (x1 !== drawing.coords[i * 4 - 2]) lifts++
    }
    expect(lifts).toBeLessThan(6)
  })
})
