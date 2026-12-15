export interface Pen {
  /** Article number, e.g. "68-46"; used in file names. */
  id: string
  name: string
  color: string
}

// STABILO Pen 68, numbers, names and colors from stabilo.com/at (December 2026)
export const STABILO_PEN_68: Pen[] = `
46 schwarz 00131a|97 schwarzgrau 4e525c|96 dunkelgrau 6a7587|95 mittelgrau 949ca7|93 warmgrau b0aca4|94 hellgrau b2c6d8
98 paynesgrau 1b426e|22 preußischblau 385095|32 ultramarinblau 134094|41 dunkelblau 0085cd|31 hellblau 008ed0|57 azurblau 19bade|11 kobaltblau hell a5daf3|51 türkisblau 009bb4
53 blaugrün 007667|36 smaragdgrün 00924d|63 grünerde 405f38|43 laubgrün 75b842|33 hellgrün aac80b|14 limettengrün c9d76e|13 eisgrün 37b6aa|12 eukalyptus 8ec3b8|16 minzgrün 87c695|34 pistazie a3bf73|35 moosgrün 7f8c47|37 schlammgrün 96864c|66 khaki bcae63
67 senf d4d072|87 curry d6b63b|23 hellgelb f7eaa0|24 zitronengelb f6e94c|44 gelb ffcc00
54 orange f28a16|30 gelbrot ec6624|25 hellorange e3b582|85 papaya e5c17e|26 apricot f3957c
40 hellrot ea5337|48 karminrot e3000f|50 dunkelrot ce1041|47 rostrot ca4d53|49 erdbeerrot ec616b|38 rötel c33f34
56 rosarot e72086|29 rosa f08a9f|28 rouge e5b5b2|17 erika e496c0|59 flieder bc99c8|58 lila a61380|19 purpur b32451|60 pflaume 955595|62 grauviolett 916792|55 violett 5b2282
65 umbra 685341|45 braun 6c412c|75 siena 834f38|89 ocker dunkel c3611a|88 ocker hell d19a56|86 beige e7d5b8
024 neongelb fce900|031 neonblau 3fc0f0|033 neongrün 85bd3f|040 neonrot f08793|054 neonorange fbbb32|056 neonpink ed6da6`
  .trim()
  .split(/[|\n]/)
  .map((entry) => {
    const parts = entry.trim().split(' ')
    return { id: '68-' + parts[0], name: parts.slice(1, -1).join(' '), color: '#' + parts[parts.length - 1] }
  })

/** Pens from dark to light: slot 0 draws the darkest parts of the picture. */
export const PEN_SETS: { name: string; pens: string[] }[] = [
  { name: 'Grautöne', pens: ['46', '97', '96', '95', '93', '94'] },
  { name: 'Nur Schwarz', pens: ['46'] },
  { name: 'Schwarz + Grau', pens: ['46', '97', '95'] },
  { name: 'Brauntöne', pens: ['46', '65', '45', '75', '89', '88'] },
  { name: 'Blautöne', pens: ['46', '98', '32', '41', '57', '11'] },
  { name: 'Grüntöne', pens: ['46', '63', '53', '36', '43', '14'] },
  { name: 'Rottöne', pens: ['46', '19', '50', '48', '49', '28'] },
  { name: 'Violetttöne', pens: ['46', '55', '58', '60', '59', '17'] },
  { name: 'Sonnenuntergang', pens: ['46', '55', '50', '30', '54', '44'] },
  { name: 'Meer', pens: ['98', '32', '41', '51', '13', '12'] },
].map((set) => ({ name: set.name, pens: set.pens.map((n) => '68-' + n) }))

export function findPen(id: string): Pen | undefined {
  return STABILO_PEN_68.find((pen) => pen.id === id)
}
