import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Drawing } from '../src/core/drawing'
import { gcodeName, writeGcode, type GcodeOptions } from '../src/core/gcode'
import { toGray } from '../src/core/image'
import { findPen, PEN_SETS, STABILO_PEN_68, type Pen } from '../src/core/pens'
import { squiggles } from '../src/core/squiggle'

const options: GcodeOptions = {
  paperWidth: 500,
  paperHeight: 700,
  travelFeed: 3000,
  drawFeed: 1500,
  border: true,
}

/** Reads the lines from a G-code file. It ignores the border, because the writer adds it. */
function parse(text: string) {
  const coords: number[] = []
  const pens: number[] = []
  const names: string[] = []
  let x = 0
  let y = 0
  let pen = 0
  let border = false
  for (const line of text.split(/\r?\n/)) {
    const tool = line.match(/^TOOL_CHANGE T=(\d+) NAME="(.*)"/)
    if (tool) names[(pen = +tool[1])] = tool[2]
    if (line === ';(Draw border)') border = true
    if (line === '') border = false
    const move = line.match(/^G([01]) X(\S+) Y(\S+)/)
    if (!move) continue
    if (move[1] === '1' && !border) {
      coords.push(x, y, +move[2], +move[3])
      pens.push(pen)
    }
    x = +move[2]
    y = +move[3]
  }
  return { coords, pens: Uint8Array.from(pens), names }
}

const commands = (text: string) => text.split(/\r?\n/).filter((l) => !/^;\((Drew|Drawing)/.test(l)).join('\n').trim()

function regenerate(text: string) {
  const { coords, pens, names } = parse(text)
  // Old files contain only the pen name.
  const oldPens = Array.from({ length: 6 }, (_, i): Pen => ({ id: '', name: names[i] ?? '', color: '' }))
  return writeGcode(coords, pens, oldPens, { ...options, border: text.includes('Draw border'), skipZeroMoves: false })
}

describe('gcode', () => {
  it('reproduces a working HexaBotArt file exactly', () => {
    const original = readFileSync(new URL('fixtures/hexabotart.gcode', import.meta.url), 'utf8')
    expect(commands(regenerate(original).text)).toBe(commands(original))
  })

  const full = new URL('../../HexaBotArt/gcode/complete_PFM_original_9_dodolennox.gcode', import.meta.url)
  it.skipIf(!existsSync(full))('reproduces a complete drawing exactly', () => {
    const original = readFileSync(full, 'utf8')
    expect(commands(regenerate(original).text) === commands(original)).toBe(true)
  })

  it('keeps the last line, skips empty moves and stays on the paper', () => {
    const coords = [0, 0, 10, 0, 10, 0, 10, 0, 10, 0, 999, 0]
    const { text, stats } = writeGcode(coords, new Uint8Array(3), [findPen('68-46')!], { ...options, border: false })
    expect(text.split('\n').filter((l) => l.startsWith('G1'))).toEqual(['G1 X10.00 Y0.00 F1500', 'G1 X250.00 Y0.00'])
    expect(stats.drawMm).toBe(250)
    expect(stats.seconds).toBeGreaterThan(10)
    expect(stats.seconds).toBeLessThan(13)
  })

  it('writes one file per pen with the border only in the first one', () => {
    const drawing = new Drawing()
    drawing.addPolyline([0, 0, 10, 0, 10, 10, 0, 10, 0, 0])
    const pens = [findPen('68-46')!, findPen('68-95')!]
    const assigned = Uint8Array.of(0, 0, 1, 1)
    const light = writeGcode(drawing.coords, assigned, pens, options, 1).text
    const dark = writeGcode(drawing.coords, assigned, pens, options, 0).text
    expect(light).toContain('TOOL_CHANGE T=1 NAME="68-95 medium gray"')
    expect(light).toContain('Draw border')
    expect(dark).not.toContain('Draw border')
    expect(dark).not.toContain('T=1')
  })

  it('writes pen names in plain ASCII', () => {
    const pen = findPen('68-22')!
    expect(gcodeName(pen)).toBe('68-22 Prussian blue')
    expect(gcodeName({ ...pen, name: pen.german! })).toBe('68-22 preussischblau')
    expect(gcodeName({ id: 'x', name: 'a"b;c#', color: '' })).toBe('x a b c')
  })
})

describe('pens', () => {
  it('has unique, complete pens and valid sets', () => {
    expect(STABILO_PEN_68).toHaveLength(65)
    expect(new Set(STABILO_PEN_68.map((p) => p.id)).size).toBe(65)
    for (const pen of STABILO_PEN_68) expect(pen.color + pen.name).toMatch(/^#[0-9a-f]{6}\D+$/)
    for (const set of PEN_SETS) for (const id of set.pens) expect(findPen(id), id).toBeDefined()
  })
})

describe('squiggles', () => {
  const params = {
    variant: 'original' as 'original' | 'squares',
    pxPerMm: 2, penWidthMm: 1, lineLengthMm: 15, lighten: 100,
    coverage: 0.9, strokeLength: 500, seed: 3, maxLines: 100000,
  }
  // White picture with a black square in the center
  const image = () => {
    const rgba = new Uint8ClampedArray(100 * 100 * 4).fill(255)
    for (let y = 30; y < 70; y++) for (let x = 30; x < 70; x++) rgba.fill(0, (y * 100 + x) * 4, (y * 100 + x) * 4 + 3)
    return toGray(rgba, 100, 100, { brightness: 0, contrast: 0, sharpen: false })
  }
  it.each(['original', 'squares'] as const)('%s draws mostly in dark areas, inside the image, repeatable', (variant) => {
    params.variant = variant
    const strokes = [...squiggles(image(), params)]
    const points = strokes.flatMap((s) => s.points)
    expect(strokes.at(-1)!.progress).toBe(1)
    expect(Math.min(...points)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...points)).toBeLessThan(100)
    expect(points.filter((v) => v >= 28 && v < 72).length / points.length).toBeGreaterThan(0.9)
    expect([...squiggles(image(), params)].flatMap((s) => s.points)).toEqual(points)
    params.variant = 'original'
  })
  it('draws nothing on white', () => {
    const white = { data: new Float32Array(100).fill(255), width: 10, height: 10 }
    expect([...squiggles(white, params)]).toHaveLength(0)
  })
})
