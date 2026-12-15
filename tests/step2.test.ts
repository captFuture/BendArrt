import { describe, expect, it } from 'vitest'
import { assignPens, Drawing, grayTone } from '../src/core/drawing'
import { aciColor, importDxf } from '../src/core/dxf'
import { findPen } from '../src/core/pens'
import { spiral } from '../src/core/spiral'
import { writeSvg } from '../src/core/svgExport'
import { flattenPath } from '../src/core/svgPath'
import { insideRuns, layoutVector, type VectorSource } from '../src/core/vector'

const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6))

describe('svg path', () => {
  it('reads lines, relative commands and closing', () => {
    const [p] = flattenPath('M10 10 h5 v5 l-5 0 z', 0.01)
    expect(p.closed).toBe(true)
    expect(p.points).toEqual([10, 10, 15, 10, 15, 15, 10, 15, 10, 10])
  })
  it('reads numbers without separators and arc flags without spaces', () => {
    const [p] = flattenPath('M0,0L1.5.5-1-1', 0.01)
    expect(p.points).toEqual([0, 0, 1.5, 0.5, -1, -1])
    const [a] = flattenPath('M0 0a5 5 0 1010 0', 0.01)
    close(a.points.slice(-2), [10, 0])
    // Half circle from (0, 0) to (10, 0) through (5, 5)
    const ys = a.points.filter((_, i) => i % 2 === 1)
    expect(Math.max(...ys)).toBeCloseTo(5, 1)
  })
  it('keeps curves within the tolerance', () => {
    const [p] = flattenPath('M0 0 C0 10 10 10 10 0', 0.01)
    close(p.points.slice(-2), [10, 0])
    // The top of this curve is at y = 7.5.
    expect(Math.max(...p.points.filter((_, i) => i % 2 === 1))).toBeCloseTo(7.5, 1)
    expect(p.points.length).toBeGreaterThan(20)
    const [q] = flattenPath('M0 0 Q5 10 10 0 T20 0', 0.01)
    expect(Math.min(...q.points.filter((_, i) => i % 2 === 1))).toBeCloseTo(-5, 1)
  })
  it('splits subpaths and treats extra pairs after M as lines', () => {
    const paths = flattenPath('M0 0 1 1 2 2 M5 5 L6 6', 0.1)
    expect(paths.map((p) => p.points)).toEqual([[0, 0, 1, 1, 2, 2], [5, 5, 6, 6]])
  })
  it('rejects garbage', () => {
    expect(() => flattenPath('M0 0 L x', 0.1)).toThrow()
  })
})

describe('fill', () => {
  const square = [0, 0, 10, 0, 10, 10, 0, 10]
  const hole = [3, 3, 7, 3, 7, 7, 3, 7]
  it('finds inside parts with even-odd and nonzero', () => {
    expect(insideRuns([square, hole], 5, true)).toEqual([[0, 3], [7, 10]])
    // The loops have the same direction, thus nonzero fills the hole.
    expect(insideRuns([square, hole], 5, false)).toEqual([[0, 10]])
  })
  const source = (fill: number): VectorSource => ({
    shapes: [{ paths: [[...square, 0, 0]], stroke: null, fill, evenOdd: false }],
    mmPerUnit: 1,
    skipped: [],
  })
  const layout = (fill: number) =>
    layoutVector(source(fill), { width: 100, height: 100, originalSize: true, rotation: 0, fill: true, hatchAngle: 0, penWidth: 1 })
  it('fits, keeps the original size and turns', () => {
    const fitted = layoutVector(source(0), { width: 100, height: 50, originalSize: false, rotation: 1, fill: false, hatchAngle: 0, penWidth: 1 })
    expect([fitted.width, fitted.height]).toEqual([50, 50])
    expect(Math.max(...fitted.drawing.coords.slice(0, fitted.drawing.count * 4))).toBeCloseTo(25)
    expect(layout(0xffffff).width).toBe(10)
  })
  it('hatches dark areas densely, light areas with dots and white not at all', () => {
    const outline = 4
    expect(layout(0xffffff).drawing.count).toBe(outline)
    const black = layout(0x000000).drawing
    const gray = layout(0x808080).drawing
    const light = layout(0xc8c8c8).drawing
    // Black: 10 + 10 crossed lines, 1 mm apart. 9 + 9 connections make two zigzags.
    expect(black.count).toBe(outline + 38)
    expect(gray.count - outline).toBeGreaterThan(3)
    expect(gray.count - outline).toBeLessThan(16)
    // Light: dots
    expect(light.count - outline).toBeGreaterThan(4)
    expect(light.coords[outline * 4 + 2] - light.coords[outline * 4]).toBeCloseTo(0.05)
    // The hatch lines stay in the shape and change direction.
    for (let i = outline; i < black.count; i++) {
      for (const v of black.coords.slice(i * 4, i * 4 + 4)) expect(Math.abs(v)).toBeLessThanOrEqual(5.0001)
    }
    expect(black.coords[outline * 4]).toBeLessThan(black.coords[outline * 4 + 2])
    expect(black.coords[(outline + 2) * 4]).toBeGreaterThan(black.coords[(outline + 2) * 4 + 2])
  })
})

describe('pens', () => {
  const drawing = new Drawing()
  for (const tone of [0x000000, 0x0000ff, 0xff0000, 0x808080, 0xe0e0e0]) drawing.add(0, 0, 1, 1, tone)
  it('picks the pen closest in color', () => {
    const colors = ['#00131a', '#e3000f', '#134094']
    expect([...assignPens(drawing, 'color', [1, 1, 1], colors)].slice(0, 3)).toEqual([0, 2, 1])
    const grays = ['#00131a', '#949ca7', '#b2c6d8']
    expect([...assignPens(drawing, 'color', [1, 1, 1], grays)].slice(3)).toEqual([1, 2])
  })
  it('picks the pen by brightness band', () => {
    expect([...assignPens(drawing, 'brightness', [1, 1], [])]).toEqual([0, 0, 0, 1, 1])
    // The narrow first range contains only black and very dark blue.
    expect([...assignPens(drawing, 'brightness', [1, 9], [])]).toEqual([0, 0, 1, 1, 1])
  })
  it('keeps only the share of lines asked for', () => {
    expect(assignPens(drawing, 'brightness', [1], [], 0.4)).toHaveLength(2)
  })
})

describe('spiral', () => {
  it('draws a zigzag spiral in the dark half only, pens by brightness', () => {
    const width = 100
    const height = 100
    const data = new Float32Array(width * height).fill(255)
    for (let y = 0; y < height; y++) for (let x = 0; x < 50; x++) data[y * width + x] = y < 50 ? 0 : 120
    const strokes = [...spiral({ data, width, height }, { pxPerMm: 1, penWidthMm: 1, spacingMm: 6 })]
    const points = strokes.flatMap((s) => s.points)
    const xs = points.filter((_, i) => i % 2 === 0)
    expect(strokes.at(-1)!.progress).toBe(1)
    expect(xs.length).toBeGreaterThan(200)
    expect(Math.max(...xs)).toBeLessThan(56)
    expect(new Set(strokes.filter((s) => s.points.length).map((s) => s.tone))).toEqual(new Set([grayTone(8), grayTone(120)]))
  })
})

describe('dxf', () => {
  const dxf = (header: string, tables: string, entities: string, blocks = '') =>
    [
      '0', 'SECTION', '2', 'HEADER', header, '0', 'ENDSEC',
      '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', tables, '0', 'ENDTAB', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'BLOCKS', blocks, '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES', entities, '0', 'ENDSEC', '0', 'EOF',
    ].filter(Boolean).join('\n')

  it('reads lines with colors, units and flips Y', () => {
    const file = dxf(
      '9\n$INSUNITS\n70\n5',
      '0\nLAYER\n2\nrot\n62\n1',
      ['0', 'LINE', '8', 'rot', '10', '0', '20', '0', '11', '10', '21', '5',
       '0', 'LINE', '8', 'rot', '62', '5', '10', '0', '20', '0', '11', '1', '21', '1'].join('\n'),
    )
    const src = importDxf(file)
    expect(src.mmPerUnit).toBe(10)
    expect(src.shapes.map((s) => s.stroke)).toEqual([0xff0000, 0x0000ff])
    expect(src.shapes[0].paths[0]).toEqual([0, -0, 10, -5])
  })

  it('reads circles, arcs, bulges, blocks and splines', () => {
    const file = dxf(
      '',
      '',
      [
        '0', 'CIRCLE', '10', '0', '20', '0', '40', '2',
        '0', 'ARC', '10', '0', '20', '0', '40', '1', '50', '0', '51', '90',
        // Half circle from (0, 0) to (2, 0). Bulge 1 goes to y < 0 in DXF.
        '0', 'LWPOLYLINE', '90', '2', '70', '0', '10', '0', '20', '0', '42', '1', '10', '2', '20', '0',
        '0', 'INSERT', '2', 'B', '10', '100', '20', '0', '41', '2', '42', '2', '50', '90',
        '0', 'SPLINE', '71', '1', '72', '4', '40', '0', '40', '0', '40', '1', '40', '1', '73', '2',
        '10', '0', '20', '0', '10', '4', '20', '4',
        '0', 'TEXT', '1', 'Hallo',
      ].join('\n'),
      ['0', 'BLOCK', '2', 'B', '0', 'LINE', '10', '0', '20', '0', '11', '1', '21', '0', '0', 'ENDBLK'].join('\n'),
    )
    const src = importDxf(file)
    expect(src.shapes).toHaveLength(5)
    const [circle, arc, bulge, insert, spline] = src.shapes.map((s) => s.paths[0])
    const radius = (p: number[]) => Math.max(...p.map(Math.abs))
    expect(radius(circle)).toBeCloseTo(2)
    close(arc.slice(-2), [0, -1])
    // The import flips Y, thus this value is positive.
    expect(Math.max(...bulge.filter((_, i) => i % 2 === 1))).toBeCloseTo(1)
    close(bulge.slice(-2), [2, 0])
    close(insert, [100, 0, 100, -2])
    close(spline.slice(-2), [4, -4])
    expect(src.skipped).toEqual(['text (convert it to lines first)'])
  })

  it('rejects files that are no DXF', () => {
    expect(() => importDxf('hello')).toThrow()
  })

  it('knows the basic colors', () => {
    expect([1, 3, 5, 7, 255].map(aciColor)).toEqual([0xff0000, 0x00ff00, 0x0000ff, 0, 0xffffff])
  })
})

describe('svg export', () => {
  it('writes one layer per pen in drawing order, paths split at gaps', () => {
    const coords = [0, 0, 1, 0, 1, 0, 2, 0, 5, 5, 6, 6]
    const svg = writeSvg(coords, Uint8Array.from([0, 0, 1]), [findPen('68-46')!, findPen('68-22')!], {
      paperWidth: 100, paperHeight: 50, penWidth: 1, border: true,
    })
    expect(svg).toContain('width="100mm" height="50mm" viewBox="-50 -25 100 50"')
    expect(svg.indexOf('68-22 Prussian blue')).toBeGreaterThan(0)
    expect(svg.indexOf('68-22 Prussian blue')).toBeLessThan(svg.indexOf('68-46 black'))
    expect(svg).toContain('<path d="M0 0L1 0L2 0"/>')
    expect(svg).toContain('<path d="M5 5L6 6"/>')
    // Only the first pen draws the border.
    expect(svg.match(/<rect/g)).toHaveLength(2)
  })
})

describe('pen changes along a line', () => {
  it('gives short runs to the pen before, but keeps long ones and separate lines', () => {
    const drawing = new Drawing()
    const tones = [...Array(20).fill(0), ...Array(3).fill(0xffffff), ...Array(20).fill(0), ...Array(15).fill(0xffffff)]
    tones.forEach((tone, i) => drawing.add(i, 0, i + 1, 0, tone))
    drawing.add(100, 0, 101, 0, 0xffffff)
    const pens = [...assignPens(drawing, 'brightness', [1, 1], [])]
    expect(pens.slice(0, 43).every((p) => p === 0)).toBe(true)
    expect(pens.slice(43, 58).every((p) => p === 1)).toBe(true)
    expect(pens[58]).toBe(1)
  })
})
