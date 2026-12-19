import { parseSvgFont, type Font } from './core/text'

/** Single-stroke fonts. See src/fonts/README.md for the licenses. */
export const FONTS = [
  { id: 'script', name: 'Hershey Script', file: 'HersheyScript1' },
  { id: 'allure', name: 'EMS Allure', file: 'EMSAllure' },
  { id: 'felix', name: 'EMS Felix', file: 'EMSFelix' },
  { id: 'tech', name: 'EMS Tech', file: 'EMSTech' },
  { id: 'readability', name: 'EMS Readability', file: 'EMSReadability' },
  { id: 'sans', name: 'Hershey Sans', file: 'HersheySans1' },
  { id: 'serif', name: 'Hershey Serif', file: 'HersheySerifMed' },
  { id: 'gothic', name: 'Hershey Gothic', file: 'HersheyGothEnglish' },
]

// The browser loads a font only when a text uses it.
const files = import.meta.glob<string>('./fonts/*.svg', { query: '?raw', import: 'default' })
const loaded = new Map<string, Promise<Font>>()

export function loadFont(id: string): Promise<Font> {
  const { file } = FONTS.find((font) => font.id === id) ?? FONTS[0]
  let font = loaded.get(file)
  if (!font) {
    font = files[`./fonts/${file}.svg`]().then(parseSvgFont)
    loaded.set(file, font)
  }
  return font
}
