import { usedPens } from './gcode'
import type { Pen } from './pens'

export interface SvgOptions {
  paperWidth: number
  paperHeight: number
  penWidth: number
  border: boolean
}

/**
 * The drawing as SVG in mm, one layer per pen (Inkscape shows them as layers), in the order the
 * machine draws them.
 */
export function writeSvg(coords: ArrayLike<number>, segmentPens: Uint8Array, pens: Pen[], o: SvgOptions): string {
  const w = o.paperWidth
  const h = o.paperHeight
  const used = usedPens(segmentPens)
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${w}mm" height="${h}mm" viewBox="${-w / 2} ${-h / 2} ${w} ${h}">`,
    `<rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" fill="#fff"/>`,
  ]
  const style = (pen: Pen) =>
    `fill="none" stroke="${pen.color}" stroke-width="${o.penWidth}" stroke-linecap="round" stroke-linejoin="round"`

  for (const p of used) {
    const pen = pens[p]
    out.push(`<g inkscape:groupmode="layer" inkscape:label="${escape(`${p + 1}: ${pen.id} ${pen.name}`)}" ${style(pen)}>`)
    if (o.border && p === used[0]) out.push(`<rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}"/>`)
    let d = ''
    let points = 0
    let x = NaN
    let y = NaN
    const flush = () => {
      if (d) out.push(`<path d="${d}"/>`)
      d = ''
      points = 0
    }
    for (let i = 0; i < segmentPens.length; i++) {
      if (segmentPens[i] !== p) continue
      const x1 = coords[i * 4]
      const y1 = coords[i * 4 + 1]
      if (x1 !== x || y1 !== y || points > 2000) {
        if (points > 2000) flush()
        d += `M${f(x1)} ${f(y1)}`
      }
      x = coords[i * 4 + 2]
      y = coords[i * 4 + 3]
      d += `L${f(x)} ${f(y)}`
      points++
    }
    flush()
    out.push('</g>')
  }
  out.push('</svg>')
  return out.join('\n') + '\n'
}

const f = (v: number) => String(Math.round(v * 100) / 100 + 0)
const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
