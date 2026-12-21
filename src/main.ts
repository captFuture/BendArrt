import './style.css'
import { choosePens, suggestPen } from './core/colors'
import { assignPens, Drawing, type PenMode } from './core/drawing'
import { importDxf } from './core/dxf'
import { gcodeName, usedPens, writeGcode, type GcodeStats } from './core/gcode'
import { formatNumber, formatPercent, isText, language, setLanguage, t, type Language, type Text } from './core/i18n'
import { optimizePath } from './core/optimize'
import { PROJECT_EXTENSION, ProjectError, readProject, writeProject } from './core/project'
import { findPen, PEN_SETS, penName, STABILO_PEN_68, type Pen } from './core/pens'
import { writeSvg } from './core/svgExport'
import { clipOutside, grow, layoutText, type Align, type Box, type TextLayer, type TextLayout } from './core/text'
import { layoutVector, type VectorSource } from './core/vector'
import { FONTS, loadFont } from './fonts'
import { fileExists, MachineError, machineFileName, machineStatus, moonrakerUrl, servedByMachine, upload } from './moonraker'
import { importSvg } from './svgImport'
import { recordVideo, videoType } from './video'
import { PaperView, renderPng, type Scene } from './view'
import type { Job, RasterStyle, WorkerMessage } from './worker'

// Drawing area of the machine (draw_width and draw_height in printer.cfg)
const MACHINE = { width: 650, height: 950 }
const PX_PER_MM = 2
const PNG_PX_PER_MM = 6
/** Pixels of the longer side of a video */
const VIDEO_SIZE = 1280
const MAX_PENS = 12
const MAX_LINES = 1_500_000

const PAPERS = [
  { name: '50 × 70 cm', width: 500, height: 700 },
  { name: 'Full BendArr, 65 × 95 cm', width: 650, height: 950 },
  { name: 'A2', width: 420, height: 594 },
  { name: 'A3', width: 297, height: 420 },
  { name: 'A4', width: 210, height: 297 },
]

interface Slot {
  pen: Pen
  weight: number
  hidden: boolean
}

const slotsOf = (ids: string[]): Slot[] =>
  ids.map((id) => ({ pen: findPen(id)!, weight: 100, hidden: false }))

const defaults = {
  language: 'en' as Language,
  paperWidth: 650,
  paperHeight: 950,
  margin: 0,
  border: true,
  brightness: 26,
  contrast: 0,
  sharpen: true,
  style: 'original' as RasterStyle,
  lighten: 110,
  coverage: 90,
  lineLength: 15,
  spiralSpacing: 3,
  fill: false,
  hatchAngle: 45,
  originalSize: false,
  penWidth: 1,
  share: 100,
  drawFeed: 1500,
  travelFeed: 3000,
  seed: 3,
  /** Address of the machine. VITE_BENDARR in .env.local sets the default. */
  address: (import.meta.env.VITE_BENDARR as string | undefined) ?? '',
  slots: slotsOf(PEN_SETS[0].pens),
  /** What selects the pen for a picture */
  penChoice: 'brightness' as 'brightness' | 'color',
  colorCount: 6,
  /** The pens of the other `penChoice` */
  otherSlots: null as Slot[] | null,
}
type Settings = typeof defaults

const STORAGE = 'bendarrt.settings'
const settings = loadSettings()
setLanguage(settings.language)
const pageTexts = findPageTexts()

type Source = { kind: 'raster'; image: ImageBitmap } | { kind: 'vector'; vector: VectorSource }

let source: Source | null = null
/** The opened file, for project files */
let sourceFile: File | null = null
let sourceName = ''
let rotation = 0
/** The lines of the picture, without the texts */
let picture = new Drawing()
/** The texts, then the picture outside of the free space of the texts */
let drawing = new Drawing()
let texts = loadTexts()
let textLayouts: TextLayout[] = []
/** The text of each text line. The text lines come first in `drawing`. */
let textOfLine = new Uint16Array(0)
let freeSpace: Box[] = []
let segmentPens: Uint8Array = new Uint8Array(0)
let reference: HTMLCanvasElement | null = null
let showReference = false
let worker: Worker | null = null
let startTimer = 0
let statsTimer = 0
let messageTimer = 0

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

const scene = (): Scene => ({
  drawing,
  segmentPens,
  colors: settings.slots.map((s) => s.pen.color),
  hidden: settings.slots.map((s) => s.hidden),
  paperWidth: settings.paperWidth,
  paperHeight: settings.paperHeight,
  margin: settings.margin,
  penWidth: settings.penWidth,
  border: settings.border,
  reference,
  showReference,
})
const view = new PaperView($<HTMLCanvasElement>('view'), scene, {
  find: (x, y) =>
    textLayouts.findLastIndex(({ bounds: b }) => x >= b.x1 - 3 && x <= b.x2 + 3 && y >= b.y1 - 3 && y <= b.y2 + 3),
  box: (i) => textLayouts[i].bounds,
  lines: (i) => textLayouts[i].lines,
  adjust: (i, dx, dy) => {
    // The text snaps to the vertical center line of the paper.
    const x = texts[i].x + dx
    return [Math.abs(x) < 4 / Math.max(0.5, view.zoomLevel()) ? -texts[i].x : dx, dy]
  },
  moved: (i, dx, dy) => {
    texts[i].x = Math.round((texts[i].x + dx) * 10) / 10
    texts[i].y = Math.round((texts[i].y + dy) * 10) / 10
    textsChanged(0)
    renderTexts()
  },
})

const currentStyle = () => (source?.kind === 'vector' ? 'vector' : settings.style)

function penMode(): PenMode {
  return currentStyle() === 'vector' ? 'color' : settings.penChoice
}

/** The pen colors change the lines, not only their pens. */
const matchesPicture = () => source?.kind === 'raster' && settings.penChoice === 'color'

// Settings

function loadSettings(): Settings {
  try {
    const stored = { ...structuredClone(defaults), ...JSON.parse(localStorage.getItem(STORAGE) ?? '{}') }
    if (Array.isArray(stored.slots) && stored.slots.length) {
      // Old settings contain only German pen names.
      for (const slot of stored.slots) slot.pen = findPen(slot.pen.id) ?? slot.pen
      return stored
    }
  } catch {
    // Use the defaults if the storage is not available.
  }
  return structuredClone(defaults)
}

function storeSettings() {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(settings))
  } catch {
    // Private mode does not keep settings.
  }
}

const TEXT_STORAGE = 'bendarrt.texts'

function loadTexts(): TextLayer[] {
  try {
    const stored = JSON.parse(localStorage.getItem(TEXT_STORAGE) ?? '[]')
    if (Array.isArray(stored)) return stored.map(checkText)
  } catch {
    // Start without texts.
  }
  return []
}

function storeTexts() {
  try {
    localStorage.setItem(TEXT_STORAGE, JSON.stringify(texts))
  } catch {
    // Private mode does not keep texts.
  }
}

/** Makes a text from a file or the storage complete and valid. */
function checkText(value: Partial<TextLayer>): TextLayer {
  const number = (v: unknown, fallback: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback
  return {
    text: typeof value.text === 'string' ? value.text : '',
    font: FONTS.some((f) => f.id === value.font) ? value.font! : FONTS[0].id,
    size: number(value.size, 25, 2, 300),
    align: (['left', 'center', 'right'] as const).find((a) => a === value.align) ?? 'center',
    lineSpacing: number(value.lineSpacing, 1.7, 0.8, 4),
    x: number(value.x, 0, -2000, 2000),
    y: number(value.y, 0, -2000, 2000),
    pen: Math.round(number(value.pen, 0, 0, MAX_PENS - 1)),
    keepFree: value.keepFree !== false,
    space: number(value.space, 5, 0, 50),
  }
}

// Language

/** Finds the fixed texts of the page. It must run before the app adds other texts. */
function findPageTexts() {
  const found: { text: Text; show: (text: string) => void }[] = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode as globalThis.Text
    const content = node.data
    const text = content.trim()
    if (isText(text)) found.push({ text, show: (translated) => (node.data = content.replace(text, translated)) })
  }
  for (const name of ['title', 'aria-label', 'placeholder']) {
    for (const element of document.querySelectorAll(`[${name}]`)) {
      const text = element.getAttribute(name)!
      if (isText(text)) found.push({ text, show: (translated) => element.setAttribute(name, translated) })
    }
  }
  return found
}

/** Functions that show the settings in the controls */
const showSettings: (() => void)[] = []

function showLanguage() {
  document.documentElement.lang = language()
  $('lang-en').ariaPressed = String(language() === 'en')
  $('lang-de').ariaPressed = String(language() === 'de')
  for (const { text, show } of pageTexts) show(t(text))
  for (const show of showSettings) show()
  renderPapers()
  renderPenSets()
  showStyle()
  renderPens()
  renderTexts()
  showPaperWarning()
  updateStats()
  $('message').hidden = true
}

// Texts

let textTimer = 0
let textRun = 0

/** Lays out the texts again. The picture does not change. */
function textsChanged(delay = 150) {
  storeTexts()
  showEmpty()
  clearTimeout(textTimer)
  textTimer = window.setTimeout(async () => {
    const run = ++textRun
    const fonts = await Promise.all(texts.map((text) => loadFont(text.font)))
    if (run !== textRun) return
    textLayouts = texts.map((text, i) => layoutText(fonts[i], text))
    showTextWarnings()
    combine()
  }, delay)
}

/** Puts the texts and the picture into one drawing. */
function combine() {
  const next = new Drawing()
  const owner: number[] = []
  textLayouts.forEach((layout, i) => {
    for (const line of layout.lines) {
      next.addPolyline(line)
      while (owner.length < next.count) owner.push(i)
    }
  })
  textOfLine = Uint16Array.from(owner)
  freeSpace = textLayouts.flatMap((layout, i) => (texts[i].keepFree ? layout.boxes.map((b) => grow(b, texts[i].space)) : []))
  addPicture(next, 0)
  drawing = next
  redistribute()
}

/** Adds the picture lines from `from` to the drawing, outside of the free space. */
function addPicture(target: Drawing, from: number) {
  const c = picture.coords
  for (let i = from; i < picture.count; i++) {
    const at = i * 4
    const tone = picture.tones[i]
    if (!freeSpace.length) target.add(c[at], c[at + 1], c[at + 2], c[at + 3], tone)
    else clipOutside(c[at], c[at + 1], c[at + 2], c[at + 3], freeSpace, (x1, y1, x2, y2) => target.add(x1, y1, x2, y2, tone))
  }
}

const textPen = (text: TextLayer) => Math.min(text.pen, settings.slots.length - 1)

function newText(): TextLayer {
  return checkText({
    text: t('Best wishes!'),
    y: Math.round(settings.paperHeight * 0.35),
    size: Math.round(Math.max(6, Math.min(30, settings.paperWidth / 30))),
  })
}

$('addtext').addEventListener('click', () => {
  texts.push(newText())
  textsChanged(0)
  renderTexts()
  $('texts').querySelector<HTMLTextAreaElement>('li:last-child textarea')?.focus()
})

/** Shows the hint for an empty page, if there is nothing to draw */
function showEmpty() {
  $('empty').hidden = !!source || texts.length > 0
}

/** The pen must stay on the paper. */
function showTextWarnings() {
  const hw = settings.paperWidth / 2
  const hh = settings.paperHeight / 2
  $('texts')
    .querySelectorAll<HTMLElement>('.warning')
    .forEach((warning, i) => {
      const outside = textLayouts[i]?.boxes.some((b) => b.x1 < -hw || b.x2 > hw || b.y1 < -hh || b.y2 > hh)
      warning.hidden = !outside
    })
}

function renderTexts() {
  const list = $('texts')
  list.replaceChildren()
  texts.forEach((text, i) => {
    const item = document.createElement('li')
    const label = t('Text {0}', i + 1)
    const changed = () => textsChanged()

    const area = document.createElement('textarea')
    area.rows = 3
    area.value = text.text
    area.ariaLabel = label
    area.spellcheck = false
    area.addEventListener('input', () => {
      text.text = area.value
      changed()
    })

    const font = document.createElement('select')
    font.ariaLabel = t('Font')
    for (const f of FONTS) font.add(new Option(f.name, f.id))
    font.value = text.font
    font.addEventListener('change', () => {
      text.font = font.value
      changed()
    })

    const pen = document.createElement('select')
    pen.ariaLabel = t('Pen')
    settings.slots.forEach((slot, p) => pen.add(new Option(`${t('Pen {0}', p + 1)}: ${penName(slot.pen)}`, String(p))))
    pen.value = String(textPen(text))
    pen.addEventListener('change', () => {
      text.pen = Number(pen.value)
      storeTexts()
      redistribute()
    })

    const slider = (name: Text, key: 'size' | 'lineSpacing' | 'space', min: number, max: number, step: number, unit: string) => {
      const box = document.createElement('label')
      box.className = 'slider'
      const output = document.createElement('output')
      const input = document.createElement('input')
      input.type = 'range'
      Object.assign(input, { min, max, step, value: String(text[key]) })
      const show = () => (output.textContent = formatNumber(text[key]) + unit)
      input.addEventListener('input', () => {
        text[key] = input.valueAsNumber
        show()
        changed()
      })
      show()
      box.append(`${t(name)} `, output, input)
      return box
    }

    const aligns = document.createElement('div')
    aligns.className = 'aligns'
    aligns.role = 'group'
    aligns.ariaLabel = t('Alignment')
    for (const [value, name] of [['left', 'Left'], ['center', 'Center'], ['right', 'Right']] as [Align, Text][]) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = t(name)
      button.ariaPressed = String(text.align === value)
      button.addEventListener('click', () => {
        text.align = value
        aligns.querySelectorAll('button').forEach((b) => (b.ariaPressed = String(b === button)))
        changed()
      })
      aligns.append(button)
    }

    const position = document.createElement('div')
    position.className = 'pair'
    for (const [axis, name, half] of [
      ['x', 'From the left mm', settings.paperWidth / 2],
      ['y', 'From the top mm', settings.paperHeight / 2],
    ] as ['x' | 'y', Text, number][]) {
      const box = document.createElement('label')
      const input = document.createElement('input')
      input.type = 'number'
      input.step = '1'
      input.value = String(Math.round((text[axis] + half) * 10) / 10)
      input.addEventListener('input', () => {
        if (input.value === '' || !Number.isFinite(input.valueAsNumber)) return
        text[axis] = input.valueAsNumber - half
        changed()
      })
      box.append(t(name), input)
      position.append(box)
    }

    const free = document.createElement('label')
    free.className = 'check'
    const freeBox = document.createElement('input')
    freeBox.type = 'checkbox'
    freeBox.checked = text.keepFree
    const space = slider('Free space', 'space', 0, 30, 1, ' mm')
    space.hidden = !text.keepFree
    freeBox.addEventListener('change', () => {
      text.keepFree = freeBox.checked
      space.hidden = !text.keepFree
      changed()
    })
    free.append(freeBox, t('Keep the picture away from the text'))

    const actions = document.createElement('div')
    actions.className = 'pair'
    const center = document.createElement('button')
    center.type = 'button'
    center.textContent = t('Center horizontally')
    center.addEventListener('click', () => {
      text.x = 0
      textsChanged(0)
      renderTexts()
    })
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = t('Remove text')
    remove.addEventListener('click', () => {
      texts.splice(i, 1)
      textsChanged(0)
      renderTexts()
    })
    actions.append(center, remove)

    const fontRow = document.createElement('div')
    fontRow.className = 'pair'
    fontRow.append(font, pen)

    const warning = document.createElement('p')
    warning.className = 'warning'
    warning.hidden = true
    warning.textContent = t('The text goes over the edge of the paper. Make it smaller or move it.')

    item.append(
      area,
      warning,
      fontRow,
      slider('Letter height', 'size', 3, 200, 1, ' mm'),
      aligns,
      slider('Line spacing', 'lineSpacing', 1, 3, 0.1, ' ×'),
      position,
      free,
      space,
      actions,
    )
    list.append(item)
  })
  showTextWarnings()
}


for (const choice of ['en', 'de'] as const) {
  $(`lang-${choice}`).addEventListener('click', () => {
    settings.language = choice
    setLanguage(choice)
    storeSettings()
    showLanguage()
  })
}

// Controls

type NumberKey = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings]
type BooleanKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

function bindNumber(key: NumberKey, changed: () => void) {
  const input = $<HTMLInputElement>(key)
  const output = input.parentElement!.querySelector('output')
  const showOutput = () => {
    if (!output) return
    const unit = input.dataset.unit ?? ''
    output.textContent = unit === ' %' ? formatPercent(input.valueAsNumber) : formatNumber(input.valueAsNumber) + unit
  }
  showSettings.push(() => {
    input.value = String(settings[key])
    showOutput()
  })
  input.addEventListener('input', () => {
    showOutput()
    if (input.value === '' || !input.checkValidity()) return
    settings[key] = input.valueAsNumber
    storeSettings()
    changed()
  })
}

function bindBoolean(key: BooleanKey, changed: () => void) {
  const input = $<HTMLInputElement>(key)
  showSettings.push(() => (input.checked = settings[key]))
  input.addEventListener('change', () => {
    settings[key] = input.checked
    storeSettings()
    changed()
  })
}

const paperChanged = () => {
  updatePaper()
  renderTexts()
  restart()
}
bindNumber('paperWidth', paperChanged)
bindNumber('paperHeight', paperChanged)
bindNumber('margin', paperChanged)
bindBoolean('border', () => {
  view.redraw()
  updateStats()
})
for (const key of ['brightness', 'contrast', 'lighten', 'coverage', 'lineLength', 'spiralSpacing', 'hatchAngle', 'penWidth'] as const) {
  bindNumber(key, restart)
}
bindBoolean('sharpen', restart)
bindBoolean('fill', restart)
bindBoolean('originalSize', restart)
bindNumber('share', redistribute)
bindNumber('drawFeed', updateStats)
bindNumber('travelFeed', updateStats)

const styleSelect = $<HTMLSelectElement>('style')
showSettings.push(() => (styleSelect.value = settings.style))
styleSelect.addEventListener('change', () => {
  settings.style = styleSelect.value as RasterStyle
  storeSettings()
  showStyle()
  restart()
})

function showStyle() {
  const style = currentStyle()
  document.querySelectorAll<HTMLElement>('[data-styles]').forEach((el) => {
    el.hidden = !el.dataset.styles!.split(' ').includes(style)
  })
  const hints: Record<PenMode, Text> = {
    brightness:
      'Pen 1 draws the darkest parts of the picture, the last pen the lightest. The slider sets the brightness range of a pen.',
    color: 'Each color in the file gets the most similar pen.',
  }
  const matching = style !== 'vector' && settings.penChoice === 'color'
  $('color-match').hidden = !matching
  $('pen-hint').textContent = t(
    matching ? 'Each area of the picture gets the pen with the most similar color.' : hints[penMode()],
  )
  $('pens').classList.toggle('by-color', penMode() === 'color')
  $('evenpens').hidden = penMode() === 'color'
}

const paperSelect = $<HTMLSelectElement>('paper')
function renderPapers() {
  const custom = paperSelect.value === 'custom'
  paperSelect.replaceChildren()
  for (const paper of PAPERS) {
    const name = isText(paper.name) ? t(paper.name) : paper.name
    paperSelect.add(new Option(t('{0}, portrait', name), `${paper.width}x${paper.height}`))
    if (paper.height <= MACHINE.width) {
      paperSelect.add(new Option(t('{0}, landscape', name), `${paper.height}x${paper.width}`))
    }
  }
  paperSelect.add(new Option(t('Custom size'), 'custom'))
  const current = `${settings.paperWidth}x${settings.paperHeight}`
  const known = [...paperSelect.options].some((option) => option.value === current)
  paperSelect.value = known && !custom ? current : 'custom'
  $('custom-paper').hidden = paperSelect.value !== 'custom'
}
paperSelect.addEventListener('change', () => {
  $('custom-paper').hidden = paperSelect.value !== 'custom'
  if (paperSelect.value === 'custom') return
  const [width, height] = paperSelect.value.split('x').map(Number)
  settings.paperWidth = width
  settings.paperHeight = height
  $<HTMLInputElement>('paperWidth').value = String(width)
  $<HTMLInputElement>('paperHeight').value = String(height)
  storeSettings()
  paperChanged()
})

function paperFits() {
  return settings.paperWidth <= MACHINE.width && settings.paperHeight <= MACHINE.height
}

function showPaperWarning() {
  const warning = $('paper-warning')
  warning.hidden = paperFits()
  warning.textContent = t(
    'Larger than the drawing area of the BendArr ({0} × {1} mm). You cannot save G-code for this size.',
    MACHINE.width,
    MACHINE.height,
  )
}

function updatePaper() {
  showPaperWarning()
  view.fit()
  updateStats()
}

// Pens

const penSet = $<HTMLSelectElement>('penset')
function renderPenSets() {
  const selected = penSet.value
  penSet.replaceChildren(new Option(t('Select …'), ''))
  PEN_SETS.forEach((set, i) => penSet.add(new Option(t(set.name), String(i))))
  penSet.value = selected
}
penSet.addEventListener('change', () => {
  if (penSet.value === '') return
  settings.slots = slotsOf(PEN_SETS[+penSet.value].pens)
  pensChanged()
})
$('addpen').addEventListener('click', () => {
  const { pen, at } = suggestPen(settings.slots.map((slot) => slot.pen))
  settings.slots.splice(at, 0, { pen, weight: 100, hidden: false })
  penSet.value = ''
  pensChanged()
})
$('evenpens').addEventListener('click', () => {
  for (const slot of settings.slots) slot.weight = 100
  pensChanged()
})

function pensChanged() {
  storeSettings()
  renderPens()
  renderTexts()
  applyPens()
}

function applyPens() {
  if (matchesPicture()) restart()
  else redistribute()
}

/** Selects the pens for the colors of the picture. */
function findPens() {
  if (source?.kind !== 'raster') return
  const pixels = prepareImage(source.image, 200, Math.round((200 * settings.paperHeight) / settings.paperWidth))
  settings.slots = slotsOf(choosePens(pixels, settings, settings.colorCount).map((pen) => pen.id))
  penSet.value = ''
  pensChanged()
}

const penChoice = $<HTMLSelectElement>('penChoice')
showSettings.push(() => (penChoice.value = settings.penChoice))
penChoice.addEventListener('change', () => {
  settings.penChoice = penChoice.value as Settings['penChoice']
  const slots = settings.otherSlots ?? settings.slots
  settings.otherSlots = settings.slots
  settings.slots = slots
  penSet.value = ''
  showStyle()
  pensChanged()
  if (settings.penChoice === 'color') findPens()
  restart()
})
bindNumber('colorCount', findPens)
$('find-pens').addEventListener('click', findPens)

function showShares() {
  const total = settings.slots.reduce((sum, s) => sum + s.weight, 0) || 1
  $('pens')
    .querySelectorAll('output')
    .forEach((output, i) => {
      output.textContent = formatPercent((settings.slots[i].weight / total) * 100)
    })
}

function renderPens() {
  const list = $('pens')
  list.replaceChildren()
  settings.slots.forEach((slot, i) => {
    const custom = !findPen(slot.pen.id)
    const label = t('Pen {0}', i + 1)
    const item = document.createElement('li')
    item.classList.toggle('off', slot.hidden)

    const swatch = document.createElement(custom ? 'input' : 'span')
    swatch.className = 'swatch'
    if (swatch instanceof HTMLInputElement) {
      swatch.type = 'color'
      swatch.value = slot.pen.color
      swatch.ariaLabel = t('{0}: color', label)
      swatch.addEventListener('change', () => {
        slot.pen = { ...slot.pen, color: swatch.value }
        storeSettings()
        applyPens()
      })
    } else {
      swatch.style.background = slot.pen.color
    }

    const select = document.createElement('select')
    select.ariaLabel = label
    for (const pen of STABILO_PEN_68) select.add(new Option(`${pen.id.slice(3)} ${penName(pen)}`, pen.id))
    select.add(new Option(t('Other pen …'), 'custom'))
    select.value = custom ? 'custom' : slot.pen.id
    select.addEventListener('change', () => {
      slot.pen = findPen(select.value) ?? { id: 'custom', name: t('Custom pen'), color: slot.pen.color }
      penSet.value = ''
      pensChanged()
    })

    const eye = document.createElement('button')
    eye.type = 'button'
    eye.textContent = slot.hidden ? t('Show') : t('Hide')
    eye.title = t('Only for the preview. Saved files always contain all pens.')
    eye.addEventListener('click', () => {
      slot.hidden = !slot.hidden
      storeSettings()
      renderPens()
      view.redraw()
    })

    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = '×'
    remove.ariaLabel = t('Remove {0}', label)
    remove.disabled = settings.slots.length === 1
    remove.addEventListener('click', () => {
      settings.slots.splice(i, 1)
      penSet.value = ''
      pensChanged()
    })

    const weight = document.createElement('input')
    weight.type = 'range'
    weight.min = '0'
    weight.max = '300'
    weight.value = String(slot.weight)
    weight.ariaLabel = t('{0}: range', label)
    weight.addEventListener('input', () => {
      slot.weight = weight.valueAsNumber
      storeSettings()
      showShares()
      redistribute()
    })

    item.append(swatch, select, eye, remove)
    if (custom) {
      const name = document.createElement('input')
      name.type = 'text'
      name.value = slot.pen.name
      name.maxLength = 40
      name.ariaLabel = t('{0}: name', label)
      name.addEventListener('input', () => {
        slot.pen = { ...slot.pen, name: name.value }
        storeSettings()
      })
      item.append(name)
    }
    item.append(weight, document.createElement('output'))
    list.append(item)
  })
  $<HTMLButtonElement>('addpen').disabled = settings.slots.length >= MAX_PENS
  showShares()
}

function choosePenOfLines(share = 1) {
  const pens = assignPens(
    drawing,
    penMode(),
    settings.slots.map((s) => s.weight),
    settings.slots.map((s) => s.pen.color),
    share,
    textOfLine.length,
  )
  textOfLine.forEach((text, i) => (pens[i] = textPen(texts[text])))
  return pens
}

function redistribute() {
  segmentPens = choosePenOfLines(settings.share / 100)
  view.redraw()
  updateStats()
}

// Open files

async function openFile(file: File) {
  if (file.name.toLowerCase().endsWith(PROJECT_EXTENSION)) return openProject(file)
  sourceName = file.name.replace(/\.[^.]+$/, '')
  await openSource(file)
}

async function openSource(file: File, project?: { rotation: number }) {
  const name = file.name.toLowerCase()
  let next: Source
  try {
    if (name.endsWith('.svg') || file.type === 'image/svg+xml') {
      next = { kind: 'vector', vector: importSvg(await file.text()) }
    } else if (name.endsWith('.dxf')) {
      next = { kind: 'vector', vector: importDxf(await file.text()) }
    } else {
      next = { kind: 'raster', image: await createImageBitmap(file, { imageOrientation: 'from-image' }) }
    }
  } catch (error) {
    const reason = error instanceof Error && !name.match(/\.(jpe?g|png|webp|gif|bmp|avif)$/) ? ` ${error.message}` : ''
    showMessage(t('Cannot open “{0}”.{1} You can open pictures (JPG, PNG, WebP …), SVG and DXF.', file.name, reason))
    return
  }
  if (next.kind === 'vector' && !next.vector.shapes.length) {
    showMessage(t('“{0}” contains nothing to draw.', file.name))
    return
  }
  if (source?.kind === 'raster') source.image.close()
  source = next
  sourceFile = file
  rotation = project?.rotation ?? 0
  $('message').hidden = true
  reference = null
  showEmpty()
  if (next.kind === 'vector' && next.vector.skipped.length) {
    showMessage(t('Not drawn: {0}.', next.vector.skipped.join(', ')))
  }
  showStyle()
  // A project keeps its pens.
  if (matchesPicture() && !project) findPens()
  else restart()
}

async function openProject(file: File) {
  let project
  try {
    project = readProject(await file.text())
  } catch (error) {
    const reason = error instanceof ProjectError && error.message === 'newer version'
      ? t('It comes from a newer version of BendArrt.')
      : ''
    showMessage(t('“{0}” is not a BendArrt project.{1}', file.name, reason && ` ${reason}`))
    return
  }
  const { language, address } = settings
  const stored = project.settings as Partial<Settings>
  Object.assign(settings, structuredClone(defaults), stored, { language, address })
  const slots = (list: unknown) =>
    Array.isArray(list) && list.length
      ? list.slice(0, MAX_PENS).map((slot: Slot) => ({ ...slot, pen: findPen(slot.pen?.id) ?? slot.pen }))
      : null
  settings.slots = slots(stored.slots) ?? structuredClone(defaults.slots)
  settings.otherSlots = slots(stored.otherSlots)
  storeSettings()
  texts = project.texts.map(checkText)
  storeTexts()
  paperSelect.value = ''
  penSet.value = ''
  sourceName = file.name.slice(0, -PROJECT_EXTENSION.length)
  showLanguage()
  view.fit()
  textsChanged(0)
  if (project.source) {
    const { data, name, type } = project.source
    await openSource(new File([data as Uint8Array<ArrayBuffer>], name, { type }), { rotation: project.rotation })
  } else {
    if (source?.kind === 'raster') source.image.close()
    source = null
    sourceFile = null
    reference = null
    showStyle()
    start()
  }
}

$('save-project').addEventListener('click', async () => {
  const { language: _, address: __, ...kept } = settings
  const data = sourceFile ? new Uint8Array(await sourceFile.arrayBuffer()) : null
  const text = writeProject({
    settings: kept,
    rotation,
    texts,
    source: sourceFile && data && { name: sourceFile.name, type: sourceFile.type, data },
  })
  download(`${fileName()}${PROJECT_EXTENSION}`, new Blob([text], { type: 'application/json' }))
})

function restart() {
  clearTimeout(startTimer)
  startTimer = window.setTimeout(start, source?.kind === 'raster' ? 200 : 60)
}

function start() {
  worker?.terminate()
  worker = null
  $('progress').hidden = true
  const widthMm = settings.paperWidth - 2 * settings.margin
  const heightMm = settings.paperHeight - 2 * settings.margin
  if (!source || widthMm < 20 || heightMm < 20) {
    picture = new Drawing()
    combine()
    if (source) showMessage(t('The margin is too large for this paper.'))
    return
  }
  if (source.kind === 'vector') startVector(source.vector, widthMm, heightMm)
  else startRaster(source.image, widthMm, heightMm)
}

function startVector(vector: VectorSource, widthMm: number, heightMm: number) {
  const layout = layoutVector(vector, {
    width: widthMm,
    height: heightMm,
    originalSize: settings.originalSize,
    rotation,
    fill: settings.fill,
    hatchAngle: settings.hatchAngle,
    penWidth: settings.penWidth,
  })
  picture = layout.drawing
  combine()
  if (settings.originalSize && (layout.width > widthMm + 0.01 || layout.height > heightMm + 0.01)) {
    const size = [Math.round(layout.width), Math.round(layout.height)]
    showMessage(t('The artwork is {0} × {1} mm. The paper edge cuts it off.', ...size))
  }
}

/** Turns the picture, cuts it to the paper format and sets its resolution. */
function prepareImage(image: ImageBitmap, width: number, height: number): Uint8ClampedArray {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.imageSmoothingQuality = 'high'
  ctx.translate(width / 2, height / 2)
  ctx.rotate((rotation * Math.PI) / 2)
  const turned = rotation % 2 === 1
  const w = image.width
  const h = image.height
  const scale = turned ? Math.max(width / h, height / w) : Math.max(width / w, height / h)
  ctx.drawImage(image, (-w * scale) / 2, (-h * scale) / 2, w * scale, h * scale)
  return ctx.getImageData(0, 0, width, height).data
}

function startRaster(image: ImageBitmap, widthMm: number, heightMm: number) {
  picture = new Drawing()
  combine()
  const width = Math.round(widthMm * PX_PER_MM)
  const height = Math.round(heightMm * PX_PER_MM)
  const job: Job = {
    rgba: prepareImage(image, width, height),
    width,
    height,
    widthMm,
    heightMm,
    tone: { brightness: settings.brightness, contrast: settings.contrast, sharpen: settings.sharpen },
    style: settings.style,
    penColors: matchesPicture() ? settings.slots.map((s) => s.pen.color) : undefined,
    spiralSpacingMm: settings.spiralSpacing,
    params: {
      pxPerMm: PX_PER_MM,
      penWidthMm: settings.penWidth,
      lineLengthMm: settings.lineLength,
      lighten: settings.lighten,
      coverage: settings.coverage / 100,
      strokeLength: 500,
      seed: settings.seed,
      maxLines: MAX_LINES,
    },
  }
  showProgress(0)
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (event: MessageEvent<WorkerMessage>) => receive(event.data)
  worker.onerror = () => {
    stopped()
    showMessage(t('The calculation stopped. Open the file again.'))
  }
  worker.postMessage(job, [job.rgba.buffer])
}

function receive(message: WorkerMessage) {
  if (message.type === 'reference') {
    reference = document.createElement('canvas')
    reference.width = message.width
    reference.height = message.height
    const ctx = reference.getContext('2d')!
    const image = ctx.createImageData(message.width, message.height)
    image.data.set(message.rgba)
    ctx.putImageData(image, 0, 0)
    if (showReference) view.redraw()
    return
  }
  let at = 0
  let tone = 0
  const from = picture.count
  for (const length of message.lengths) {
    const lines = Math.max(0, length - 1)
    picture.addPolyline(message.points.subarray(at, at + length * 2), message.tones.slice(tone, tone + lines))
    at += length * 2
    tone += lines
  }
  addPicture(drawing, from)
  if (message.done) {
    stopped()
  } else {
    segmentPens = choosePenOfLines()
    view.continue()
    showProgress(message.progress)
  }
}

/** The calculation is complete, or the user stopped it. */
function stopped() {
  worker?.terminate()
  worker = null
  $('progress').hidden = true
  redistribute()
}

function showProgress(value: number) {
  const box = $('progress')
  box.hidden = false
  box.querySelector('progress')!.value = value
  box.querySelector('span')!.textContent =
    t('{0}, {1} lines', formatPercent(value * 100), formatNumber(drawing.count))
}

// Save files

/** The optimized drawing. The app keeps it until a value in `key` changes. */
let planned: { key: unknown[]; path: ReturnType<typeof optimizePath> } | null = null

function machinePath() {
  const corner = settings.border ? [-settings.paperWidth / 2, -settings.paperHeight / 2] : [0, 0]
  const key = [drawing, segmentPens, settings.penWidth, ...corner]
  if (!planned || key.some((value, i) => value !== planned!.key[i])) {
    const path = optimizePath(drawing.coords, segmentPens, {
      join: settings.penWidth,
      startX: corner[0],
      startY: corner[1],
    })
    planned = { key, path }
  }
  return planned.path
}

/** The pens with names in the current language, for the files */
const namedPens = (): Pen[] => settings.slots.map(({ pen }) => ({ ...pen, name: penName(pen) }))

function createGcode(onlyPen?: number) {
  const path = machinePath()
  return writeGcode(
    path.coords,
    path.pens,
    namedPens(),
    settings,
    onlyPen,
  )
}

function updateStats() {
  clearTimeout(statsTimer)
  const ready = () => !worker && segmentPens.length > 0
  if (!ready()) showStats(null)
  statsTimer = window.setTimeout(() => showStats(ready() ? createGcode().stats : null), 150)
}

function showStats(stats: GcodeStats | null) {
  $<HTMLButtonElement>('send').disabled = !stats || !paperFits()
  $<HTMLButtonElement>('save').disabled = !stats || !paperFits()
  $<HTMLButtonElement>('save-pens').disabled = !stats || !paperFits()
  $<HTMLButtonElement>('save-svg').disabled = !stats
  $<HTMLButtonElement>('save-png').disabled = !stats
  $<HTMLButtonElement>('save-video').disabled = !stats
  $('stats').replaceChildren(...(stats ? statRows(stats) : []))
}

function statRows(stats: GcodeStats): HTMLElement[] {
  const minutes = Math.round(stats.seconds / 60)
  const rows = [
    [t('Drawing time approx.'), minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`],
    [t('Line length'), `${Math.round(stats.drawMm / 1000)} m`],
    [t('Lines'), formatNumber(stats.lines)],
    [t('Pen lifts'), `${formatNumber(stats.penLifts)} ×`],
    [t('Pen changes'), `${stats.toolChanges} ×`],
  ]
  return rows.flatMap(([term, value]) => {
    const dt = document.createElement('dt')
    const dd = document.createElement('dd')
    dt.textContent = term
    dd.textContent = value
    return [dt, dd]
  })
}

const fileSafe = (name: string) => name.replace(/[^\p{L}\p{N}_-]+/gu, '_')
const fileName = () => fileSafe(sourceName) || 'BendArrt'

function download(name: string, content: string | Blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(typeof content === 'string' ? new Blob([content], { type: 'text/plain' }) : content)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

$('save').addEventListener('click', () => download(`${fileName()}.gcode`, createGcode().text))

$('save-svg').addEventListener('click', () => {
  const path = machinePath()
  const svg = writeSvg(path.coords, path.pens, namedPens(), settings)
  download(`${fileName()}.svg`, new Blob([svg], { type: 'image/svg+xml' }))
})

$('save-png').addEventListener('click', async () => {
  const button = $<HTMLButtonElement>('save-png')
  button.disabled = true
  try {
    download(`${fileName()}.png`, await renderPng(scene(), PNG_PX_PER_MM))
  } catch {
    showMessage(t('The picture is too large for the browser.'))
  } finally {
    button.disabled = false
  }
})

// Video of the drawing

const videoDialog = $<HTMLDialogElement>('video-dialog')
const videoStart = $<HTMLButtonElement>('video-start')
let videoRun: AbortController | null = null

$('save-video').addEventListener('click', () => {
  $('video-error').hidden = true
  $('video-progress').hidden = true
  if (!videoType()) {
    $('video-error').textContent = t('This browser cannot record videos.')
    $('video-error').hidden = false
  }
  videoStart.disabled = !videoType()
  videoDialog.showModal()
})

videoDialog.addEventListener('close', () => videoRun?.abort())

videoStart.addEventListener('click', async () => {
  if (videoRun) return videoRun.abort()
  const run = (videoRun = new AbortController())
  const progress = $<HTMLProgressElement>('video-progress')
  const seconds = Math.max(5, Math.min(600, Number($<HTMLInputElement>('video-seconds').value) || 20))
  $('video-error').hidden = true
  progress.value = 0
  progress.hidden = false
  videoStart.textContent = t('Stop recording')
  try {
    const path = machinePath()
    const drawn = { ...scene(), drawing: { coords: path.coords } as Drawing, segmentPens: path.pens }
    const { blob, extension } = await recordVideo(drawn, {
      seconds,
      size: VIDEO_SIZE,
      hold: 1.5,
      fps: 30,
      onProgress: (done) => (progress.value = done),
      signal: run.signal,
    })
    download(`${fileName()}.${extension}`, blob)
    videoDialog.close()
  } catch (error) {
    if (!run.signal.aborted) {
      $('video-error').textContent = t('The recording failed.')
      $('video-error').hidden = false
    }
  } finally {
    videoRun = null
    progress.hidden = true
    videoStart.textContent = t('Record video')
  }
})

type DirectoryPicker = (options: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>

$('save-pens').addEventListener('click', async () => {
  const files = usedPens(segmentPens).map((pen) => ({
    name: `${fileName()}_pen${pen}_${fileSafe(gcodeName(namedPens()[pen]))}.gcode`,
    text: createGcode(pen).text,
  }))
  const picker = (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker
  if (!picker) {
    // Firefox and Safari cannot write to a folder.
    for (const file of files) download(file.name, file.text)
    return
  }
  try {
    const folder = await picker.call(window, { mode: 'readwrite' })
    for (const file of files) {
      const writable = await (await folder.getFileHandle(file.name, { create: true })).createWritable()
      await writable.write(file.text)
      await writable.close()
    }
    showMessage(t('Saved {0} files in “{1}”.', files.length, folder.name))
  } catch (error) {
    if ((error as DOMException).name !== 'AbortError') {
      showMessage(t('Cannot save to this folder. Select a different folder.'))
    }
  }
})

// Send to the machine

const sendDialog = $<HTMLDialogElement>('send-dialog')
const addressInput = $<HTMLInputElement>('address')
const nameInput = $<HTMLInputElement>('send-name')
let onMachine = false
let machineIdle = false
let sending = false
let statusTimer = 0
/** Number of the last check. The app ignores late answers from older checks. */
let statusRun = 0

servedByMachine().then((yes) => {
  onMachine = yes
  $('send-address').hidden = yes
})

const machineBase = () => (onMachine ? '' : moonrakerUrl(addressInput.value))

$('send').addEventListener('click', () => {
  addressInput.value = settings.address
  nameInput.value = machineFileName(fileName())
  const first = usedPens(machinePath().pens)[0]
  $('send-start').textContent = t(
    'The BendArr moves immediately when you start the drawing. Attach the paper and clear the area. The machine homes first. Then it waits for the first pen ({0}).',
    gcodeName(namedPens()[first]),
  )
  $('send-error').hidden = true
  $('machine-status').textContent = ''
  machineIdle = false
  showSendButtons()
  sendDialog.showModal()
  checkMachine()
})
sendDialog.addEventListener('close', () => {
  clearTimeout(statusTimer)
  statusRun++
})

function showSendButtons() {
  $<HTMLButtonElement>('send-upload').disabled = sending
  $<HTMLButtonElement>('send-draw').disabled = sending || !machineIdle
}

async function checkMachine() {
  clearTimeout(statusTimer)
  const run = ++statusRun
  let text: string
  let idle = false
  let exists = false
  try {
    const base = machineBase()
    const status = await machineStatus(base)
    ;({ text, idle } = status)
    exists = await fileExists(base, machineFileName(nameInput.value))
  } catch (error) {
    text = errorText(error)
    idle = false
  }
  if (run !== statusRun || !sendDialog.open) return
  machineIdle = idle
  if (!sending) $('machine-status').textContent = text
  $('send-exists').hidden = !exists
  showSendButtons()
  statusTimer = window.setTimeout(checkMachine, 4000)
}

const errorText = (error: unknown) =>
  error instanceof MachineError ? error.message : t('Cannot read the answer of the BendArr.')

function recheckSoon() {
  // The status is for the old address.
  machineIdle = false
  showSendButtons()
  clearTimeout(statusTimer)
  statusRun++
  statusTimer = window.setTimeout(checkMachine, 500)
}
addressInput.addEventListener('input', () => {
  settings.address = addressInput.value
  storeSettings()
  $('machine-status').textContent = ''
  recheckSoon()
})
nameInput.addEventListener('input', recheckSoon)

async function send(draw: boolean) {
  if (sending) return
  sending = true
  $('send-error').hidden = true
  $('machine-status').textContent = t('Uploading …')
  showSendButtons()
  try {
    const name = machineFileName(nameInput.value)
    const started = await upload(machineBase(), name, createGcode().text, draw)
    sendDialog.close()
    showMessage(
      started
        ? t('The BendArr starts “{0}”.', name)
        : draw
          ? t('The upload of “{0}” is complete, but the BendArr did not start. Check Mainsail.', name)
          : t('“{0}” is now on the BendArr.', name),
    )
  } catch (error) {
    $('send-error').textContent = errorText(error)
    $('send-error').hidden = false
  } finally {
    sending = false
    if (sendDialog.open) checkMachine()
  }
}
$('send-upload').addEventListener('click', () => send(false))
$('send-draw').addEventListener('click', () => send(true))
sendDialog.querySelector('form')!.addEventListener('keydown', (e) => {
  // Enter in a text field must not start the machine.
  if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault()
})

// Buttons, drag and drop

function showMessage(text: string) {
  $('message').textContent = text
  $('message').hidden = false
  clearTimeout(messageTimer)
  messageTimer = window.setTimeout(() => ($('message').hidden = true), 7000)
}

function show(which: 'drawing' | 'reference') {
  showReference = which === 'reference'
  $('show-drawing').ariaPressed = String(!showReference)
  $('show-reference').ariaPressed = String(showReference)
  view.redraw()
}
$('show-drawing').addEventListener('click', () => show('drawing'))
$('show-reference').addEventListener('click', () => show('reference'))
$('zoom-in').addEventListener('click', () => view.zoomCenter(1.4))
$('zoom-out').addEventListener('click', () => view.zoomCenter(1 / 1.4))
$('zoom-fit').addEventListener('click', () => view.fit())
$('stop').addEventListener('click', stopped)
$('rotate').addEventListener('click', () => {
  rotation = (rotation + 1) % 4
  restart()
})
$('reroll').addEventListener('click', () => {
  settings.seed = Math.floor(Math.random() * 2 ** 31)
  storeSettings()
  restart()
})

$('reset').addEventListener('click', () => {
  if (!confirm(t('Reset all settings and pens to the defaults?'))) return
  // The language and the address of the machine stay.
  const { language, address } = settings
  Object.assign(settings, structuredClone(defaults), { language, address })
  storeSettings()
  paperSelect.value = ''
  penSet.value = ''
  showLanguage()
  view.fit()
  restart()
})

const fileInput = $<HTMLInputElement>('file')
fileInput.addEventListener('change', () => {
  if (fileInput.files?.[0]) openFile(fileInput.files[0])
  fileInput.value = ''
})
const stage = $('stage')
window.addEventListener('dragover', (e) => {
  e.preventDefault()
  stage.classList.add('drop')
})
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) stage.classList.remove('drop')
})
window.addEventListener('drop', (e) => {
  e.preventDefault()
  stage.classList.remove('drop')
  if (e.dataTransfer?.files[0]) openFile(e.dataTransfer.files[0])
})

showLanguage()
view.fit()
