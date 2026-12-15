import { language, type Text } from './i18n'

export interface Pen {
  /** Article number, for example "68-46". File names contain it. */
  id: string
  name: string
  german?: string
  color: string
}

// Numbers, German names and colors from stabilo.com/at (December 2026)
export const STABILO_PEN_68: Pen[] = `
46 black/schwarz 00131a|97 anthracite/schwarzgrau 4e525c|96 dark gray/dunkelgrau 6a7587|95 medium gray/mittelgrau 949ca7|93 warm gray/warmgrau b0aca4|94 light gray/hellgrau b2c6d8
98 Payne’s gray/paynesgrau 1b426e|22 Prussian blue/preußischblau 385095|32 ultramarine/ultramarinblau 134094|41 dark blue/dunkelblau 0085cd|31 light blue/hellblau 008ed0|57 azure/azurblau 19bade|11 light cobalt blue/kobaltblau hell a5daf3|51 turquoise/türkisblau 009bb4
53 blue green/blaugrün 007667|36 emerald green/smaragdgrün 00924d|63 earth green/grünerde 405f38|43 leaf green/laubgrün 75b842|33 light green/hellgrün aac80b|14 lime green/limettengrün c9d76e|13 ice green/eisgrün 37b6aa|12 eucalyptus/eukalyptus 8ec3b8|16 mint green/minzgrün 87c695|34 pistachio/pistazie a3bf73|35 moss green/moosgrün 7f8c47|37 mud green/schlammgrün 96864c|66 khaki/khaki bcae63
67 mustard/senf d4d072|87 curry/curry d6b63b|23 light yellow/hellgelb f7eaa0|24 lemon yellow/zitronengelb f6e94c|44 yellow/gelb ffcc00
54 orange/orange f28a16|30 yellow red/gelbrot ec6624|25 light orange/hellorange e3b582|85 papaya/papaya e5c17e|26 apricot/apricot f3957c
40 light red/hellrot ea5337|48 carmine/karminrot e3000f|50 dark red/dunkelrot ce1041|47 rust red/rostrot ca4d53|49 strawberry red/erdbeerrot ec616b|38 red chalk/rötel c33f34
56 pink/rosarot e72086|29 rose/rosa f08a9f|28 blush/rouge e5b5b2|17 heather/erika e496c0|59 light lilac/flieder bc99c8|58 lilac/lila a61380|19 purple/purpur b32451|60 plum/pflaume 955595|62 gray violet/grauviolett 916792|55 violet/violett 5b2282
65 umber/umbra 685341|45 brown/braun 6c412c|75 sienna/siena 834f38|89 dark ocher/ocker dunkel c3611a|88 light ocher/ocker hell d19a56|86 beige/beige e7d5b8
024 neon yellow/neongelb fce900|031 neon blue/neonblau 3fc0f0|033 neon green/neongrün 85bd3f|040 neon red/neonrot f08793|054 neon orange/neonorange fbbb32|056 neon pink/neonpink ed6da6
`
  .trim()
  .split(/[|\n]/)
  .map((entry) => {
    const [, number, name, german, color] = entry.trim().match(/^(\d+) (.+)\/(.+) (\w+)$/)!
    return { id: `68-${number}`, name, german, color: `#${color}` }
  })

/** The pens go from dark to light. The first pen draws the darkest parts. */
export const PEN_SETS: { name: Text; pens: string[] }[] = [
  { name: 'Grays', pens: ['68-46', '68-97', '68-96', '68-95', '68-93', '68-94'] },
  { name: 'Black only', pens: ['68-46'] },
  { name: 'Black + gray', pens: ['68-46', '68-97', '68-95'] },
  { name: 'Browns', pens: ['68-46', '68-65', '68-45', '68-75', '68-89', '68-88'] },
  { name: 'Blues', pens: ['68-46', '68-98', '68-32', '68-41', '68-57', '68-11'] },
  { name: 'Greens', pens: ['68-46', '68-63', '68-53', '68-36', '68-43', '68-14'] },
  { name: 'Reds', pens: ['68-46', '68-19', '68-50', '68-48', '68-49', '68-28'] },
  { name: 'Violets', pens: ['68-46', '68-55', '68-58', '68-60', '68-59', '68-17'] },
  { name: 'Sunset', pens: ['68-46', '68-55', '68-50', '68-30', '68-54', '68-44'] },
  { name: 'Sea', pens: ['68-98', '68-32', '68-41', '68-51', '68-13', '68-12'] },
]

export function findPen(id: string): Pen | undefined {
  return STABILO_PEN_68.find((pen) => pen.id === id)
}

/** Name of the pen in the current language */
export const penName = (pen: Pen) => (language() === 'de' && pen.german) || pen.name
