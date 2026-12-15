import './style.css'
import { assignPens, Drawing, type PenMode } from './core/drawing'
import { importDxf } from './core/dxf'
import { gcodeName, usedPens, writeGcode, type GcodeStats } from './core/gcode'
import { optimizePath } from './core/optimize'
import { findPen, PEN_SETS, STABILO_PEN_68, type Pen } from './core/pens'
import { writeSvg } from './core/svgExport'
import { layoutVector, type VectorSource } from './core/vector'
import { fileExists, MachineError, machineFileName, machineStatus, moonrakerUrl, servedByMachine, upload } from './moonraker'
import { importSvg } from './svgImport'
import { PaperView, renderPng, type Scene } from './view'
import type { Job, RasterStyle, WorkerMessage } from './worker'

// Drawing area of the machine (printer.cfg: draw_width, draw_height)
const MACHINE = { width: 650, height: 950 }
const PX_PER_MM = 2
const PNG_PX_PER_MM = 6
const MAX_PENS = 6
const MAX_LINES = 1_500_000

const PAPERS = [
  { name: '50 × 70 cm', width: 500, height: 700 },
  { name: 'BendArr ganz, 65 × 95 cm', width: 650, height: 950 },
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
  /** Address of the machine. VITE_BENDARR in .env.local sets it for the dev server. */
  address: (import.meta.env.VITE_BENDARR as string | undefined) ?? '',
  slots: slotsOf(PEN_SETS[0].pens),
}
type Settings = typeof defaults

const STORAGE = 'bendarrt.settings'
const settings = loadSettings()

/** What was opened: a picture, or lines from a vector file */
type Source = { kind: 'raster'; image: ImageBitmap } | { kind: 'vector'; vector: VectorSource }

let source: Source | null = null
let sourceName = ''
let rotation = 0
let drawing = new Drawing()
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
const view = new PaperView($<HTMLCanvasElement>('view'), scene)

/** Style of the current source: one of the picture styles, or "vector" */
const currentStyle = () => (source?.kind === 'vector' ? 'vector' : settings.style)

function penMode(): PenMode {
  return currentStyle() === 'vector' ? 'color' : 'brightness'
}

// ---------------------------------------------------------------------------------------------
// Settings

function loadSettings(): Settings {
  try {
    const stored = { ...defaults, ...JSON.parse(localStorage.getItem(STORAGE) ?? '{}') }
    if (Array.isArray(stored.slots) && stored.slots.length) return stored
  } catch {
    // Broken or blocked storage: start with the defaults
  }
  return { ...defaults }
}

function storeSettings() {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(settings))
  } catch {
    // Private mode: settings just do not survive a reload
  }
}

type NumberKey = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings]
type BooleanKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

function bindNumber(key: NumberKey, changed: () => void) {
  const input = $<HTMLInputElement>(key)
  const output = input.parentElement!.querySelector('output')
  const show = () => {
    if (output) output.textContent = input.value.replace('.', ',') + (input.dataset.unit ?? '')
  }
  input.value = String(settings[key])
  show()
  input.addEventListener('input', () => {
    show()
    if (input.value === '' || !input.checkValidity()) return
    settings[key] = input.valueAsNumber
    storeSettings()
    changed()
  })
}

function bindBoolean(key: BooleanKey, changed: () => void) {
  const input = $<HTMLInputElement>(key)
  input.checked = settings[key]
  input.addEventListener('change', () => {
    settings[key] = input.checked
    storeSettings()
    changed()
  })
}

const paperChanged = () => {
  updatePaper()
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
styleSelect.value = settings.style
styleSelect.addEventListener('change', () => {
  settings.style = styleSelect.value as RasterStyle
  storeSettings()
  showStyle()
  restart()
})

/** Shows the controls that belong to the current style */
function showStyle() {
  const style = currentStyle()
  document.querySelectorAll<HTMLElement>('[data-styles]').forEach((el) => {
    el.hidden = !el.dataset.styles!.split(' ').includes(style)
  })
  const hints: Record<PenMode, string> = {
    brightness:
      'Stift 1 zeichnet die dunkelsten Stellen im Bild, der letzte Stift die hellsten. Der Regler bestimmt, wie groß der Helligkeitsbereich eines Stifts ist.',
    color: 'Jede Farbe der Datei wird mit dem ähnlichsten Stift gezeichnet.',
  }
  $('pen-hint').textContent = hints[penMode()]
  $('pens').classList.toggle('by-color', penMode() === 'color')
}

const paperSelect = $<HTMLSelectElement>('paper')
for (const paper of PAPERS) {
  paperSelect.add(new Option(`${paper.name}, hoch`, `${paper.width}x${paper.height}`))
  if (paper.height <= MACHINE.width) {
    paperSelect.add(new Option(`${paper.name}, quer`, `${paper.height}x${paper.width}`))
  }
}
paperSelect.add(new Option('Eigenes Format', 'custom'))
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
const currentPaper = `${settings.paperWidth}x${settings.paperHeight}`
paperSelect.value = [...paperSelect.options].some((o) => o.value === currentPaper) ? currentPaper : 'custom'
$('custom-paper').hidden = paperSelect.value !== 'custom'

function paperFits() {
  return settings.paperWidth <= MACHINE.width && settings.paperHeight <= MACHINE.height
}

function updatePaper() {
  const warning = $('paper-warning')
  warning.hidden = paperFits()
  warning.textContent = `Größer als die Zeichenfläche des BendArr (${MACHINE.width} × ${MACHINE.height} mm). GCODE lässt sich so nicht speichern.`
  view.fit()
  updateStats()
}

// ---------------------------------------------------------------------------------------------
// Pens

const penSet = $<HTMLSelectElement>('penset')
penSet.add(new Option('Auswählen …', ''))
PEN_SETS.forEach((set, i) => penSet.add(new Option(set.name, String(i))))
penSet.addEventListener('change', () => {
  if (penSet.value === '') return
  settings.slots = slotsOf(PEN_SETS[+penSet.value].pens)
  pensChanged()
})
$('addpen').addEventListener('click', () => {
  settings.slots.push({ pen: STABILO_PEN_68[0], weight: 100, hidden: false })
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
  redistribute()
}

function showShares() {
  const total = settings.slots.reduce((sum, s) => sum + s.weight, 0) || 1
  $('pens')
    .querySelectorAll('output')
    .forEach((output, i) => {
      output.textContent = `${Math.round((settings.slots[i].weight / total) * 100)} %`
    })
}

function renderPens() {
  const list = $('pens')
  list.replaceChildren()
  settings.slots.forEach((slot, i) => {
    const custom = !findPen(slot.pen.id)
    const label = `Stift ${i + 1}`
    const item = document.createElement('li')
    item.classList.toggle('off', slot.hidden)

    const swatch = document.createElement(custom ? 'input' : 'span')
    swatch.className = 'swatch'
    if (swatch instanceof HTMLInputElement) {
      swatch.type = 'color'
      swatch.value = slot.pen.color
      swatch.ariaLabel = `${label}: Farbe`
      swatch.addEventListener('change', () => {
        slot.pen = { ...slot.pen, color: swatch.value }
        storeSettings()
        redistribute()
      })
    } else {
      swatch.style.background = slot.pen.color
    }

    const select = document.createElement('select')
    select.ariaLabel = label
    for (const pen of STABILO_PEN_68) select.add(new Option(`${pen.id.slice(3)} ${pen.name}`, pen.id))
    select.add(new Option('Anderer Stift …', 'eigen'))
    select.value = custom ? 'eigen' : slot.pen.id
    select.addEventListener('change', () => {
      slot.pen = findPen(select.value) ?? { id: 'eigen', name: 'Eigener Stift', color: slot.pen.color }
      penSet.value = ''
      pensChanged()
    })

    const eye = document.createElement('button')
    eye.type = 'button'
    eye.textContent = slot.hidden ? 'Zeigen' : 'Ausblenden'
    eye.title = 'Nur für die Vorschau, gespeichert werden immer alle Stifte'
    eye.addEventListener('click', () => {
      slot.hidden = !slot.hidden
      storeSettings()
      renderPens()
      view.redraw()
    })

    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = '×'
    remove.ariaLabel = `${label} entfernen`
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
    weight.ariaLabel = `${label}: Anteil`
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
      name.ariaLabel = `${label}: Name`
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

function redistribute() {
  segmentPens = assignPens(
    drawing,
    penMode(),
    settings.slots.map((s) => s.weight),
    settings.slots.map((s) => s.pen.color),
    settings.share / 100,
  )
  view.redraw()
  updateStats()
}

// ---------------------------------------------------------------------------------------------
// Opening files

async function openFile(file: File) {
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
    showMessage(`„${file.name}“ lässt sich nicht öffnen.${reason} Möglich sind Bilder (JPG, PNG, WebP …), SVG und DXF.`)
    return
  }
  if (next.kind === 'vector' && !next.vector.shapes.length) {
    showMessage(`In „${file.name}“ ist nichts zu zeichnen.`)
    return
  }
  if (source?.kind === 'raster') source.image.close()
  source = next
  sourceName = file.name.replace(/\.[^.]+$/, '')
  rotation = 0
  $('message').hidden = true
  reference = null
  $('empty').hidden = true
  if (next.kind === 'vector' && next.vector.skipped.length) {
    showMessage(`Nicht gezeichnet: ${next.vector.skipped.join(', ')}.`)
  }
  showStyle()
  restart()
}

function restart() {
  clearTimeout(startTimer)
  if (source) startTimer = window.setTimeout(start, source.kind === 'vector' ? 60 : 200)
}

function start() {
  worker?.terminate()
  worker = null
  $('progress').hidden = true
  const widthMm = settings.paperWidth - 2 * settings.margin
  const heightMm = settings.paperHeight - 2 * settings.margin
  if (!source || widthMm < 20 || heightMm < 20) {
    drawing = new Drawing()
    redistribute()
    if (source) showMessage('Der Rand ist zu groß für dieses Papier.')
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
  drawing = layout.drawing
  redistribute()
  if (settings.originalSize && (layout.width > widthMm + 0.01 || layout.height > heightMm + 0.01)) {
    showMessage(`Die Grafik ist ${Math.round(layout.width)} × ${Math.round(layout.height)} mm groß und wird am Papierrand abgeschnitten.`)
  }
}

/** Image turned, center-cropped to the paper and scaled to the working resolution. */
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
  drawing = new Drawing()
  redistribute()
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
    showMessage('Die Berechnung ist abgebrochen. Bitte die Datei noch einmal öffnen.')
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
    for (let i = 0; i < message.gray.length; i++) {
      image.data.fill(message.gray[i], i * 4, i * 4 + 3)
      image.data[i * 4 + 3] = 255
    }
    ctx.putImageData(image, 0, 0)
    if (showReference) view.redraw()
    return
  }
  let at = 0
  let tone = 0
  for (const length of message.lengths) {
    const lines = Math.max(0, length - 1)
    drawing.addPolyline(message.points.subarray(at, at + length * 2), message.tones.slice(tone, tone + lines))
    at += length * 2
    tone += lines
  }
  if (message.done) {
    stopped()
  } else {
    segmentPens = assignPens(drawing, penMode(), settings.slots.map((s) => s.weight), [])
    view.continue()
    showProgress(message.progress)
  }
}

/** Finished or stopped early: hand out the pens for the lines that exist. */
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
    `${Math.round(value * 100)} %, ${drawing.count.toLocaleString('de-AT')} Linien`
}

// ---------------------------------------------------------------------------------------------
// Saving

/** The finished drawing in the order the machine draws it, kept until something changes */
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

function createGcode(onlyPen?: number) {
  const path = machinePath()
  return writeGcode(
    path.coords,
    path.pens,
    settings.slots.map((s) => s.pen),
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
  $('stats').replaceChildren(...(stats ? statRows(stats) : []))
}

function statRows(stats: GcodeStats): HTMLElement[] {
  const minutes = Math.round(stats.seconds / 60)
  const rows = [
    ['Zeichenzeit ca.', minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`],
    ['Strichlänge', `${Math.round(stats.drawMm / 1000)} m`],
    ['Linien', stats.lines.toLocaleString('de-AT')],
    ['Stift heben', `${stats.penLifts.toLocaleString('de-AT')} ×`],
    ['Stifte einsetzen', `${stats.toolChanges} ×`],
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

function download(name: string, content: string | Blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(typeof content === 'string' ? new Blob([content], { type: 'text/plain' }) : content)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

$('save').addEventListener('click', () => download(`${fileSafe(sourceName)}.gcode`, createGcode().text))

$('save-svg').addEventListener('click', () => {
  const path = machinePath()
  const svg = writeSvg(path.coords, path.pens, settings.slots.map((s) => s.pen), settings)
  download(`${fileSafe(sourceName)}.svg`, new Blob([svg], { type: 'image/svg+xml' }))
})

$('save-png').addEventListener('click', async () => {
  const button = $<HTMLButtonElement>('save-png')
  button.disabled = true
  try {
    download(`${fileSafe(sourceName)}.png`, await renderPng(scene(), PNG_PX_PER_MM))
  } catch {
    showMessage('Das Bild war zu groß für den Browser.')
  } finally {
    button.disabled = false
  }
})

type DirectoryPicker = (options: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>

$('save-pens').addEventListener('click', async () => {
  const files = usedPens(segmentPens).map((pen) => ({
    name: `${fileSafe(sourceName)}_pen${pen}_${fileSafe(gcodeName(settings.slots[pen].pen))}.gcode`,
    text: createGcode(pen).text,
  }))
  const picker = (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker
  if (!picker) {
    // Firefox and Safari cannot write into a folder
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
    showMessage(`${files.length} Dateien in „${folder.name}“ gespeichert.`)
  } catch (error) {
    if ((error as DOMException).name !== 'AbortError') {
      showMessage('Speichern in diesen Ordner hat nicht geklappt. Bitte einen anderen Ordner wählen.')
    }
  }
})

// ---------------------------------------------------------------------------------------------
// Sending to the machine

const sendDialog = $<HTMLDialogElement>('send-dialog')
const addressInput = $<HTMLInputElement>('address')
const nameInput = $<HTMLInputElement>('send-name')
let onMachine = false
let machineIdle = false
let sending = false
let statusTimer = 0
/** Grows with every check, so a late answer for an old address or name is dropped */
let statusRun = 0

servedByMachine().then((yes) => {
  onMachine = yes
  $('send-address').hidden = yes
})

const machineBase = () => (onMachine ? '' : moonrakerUrl(addressInput.value))

$('send').addEventListener('click', () => {
  addressInput.value = settings.address
  nameInput.value = machineFileName(fileSafe(sourceName))
  const first = usedPens(machinePath().pens)[0]
  $('send-start').textContent =
    `Beim Zeichnen fährt der BendArr sofort los: Papier einspannen und Weg frei machen. Er fährt zuerst die Endschalter an und wartet dann auf den ersten Stift (${gcodeName(settings.slots[first].pen)}).`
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
  error instanceof MachineError ? error.message : 'Die Antwort des BendArr war nicht zu verstehen.'

function recheckSoon() {
  // The state belongs to the old address until the new one has answered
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
  $('machine-status').textContent = 'Wird hochgeladen …'
  showSendButtons()
  try {
    const name = machineFileName(nameInput.value)
    const started = await upload(machineBase(), name, createGcode().text, draw)
    sendDialog.close()
    showMessage(
      started
        ? `Der BendArr beginnt mit „${name}“.`
        : draw
          ? `„${name}“ ist hochgeladen, aber der BendArr hat nicht begonnen. Bitte in Mainsail nachsehen.`
          : `„${name}“ liegt jetzt auf dem BendArr.`,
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
  // Enter in a text field must not press a button
  if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault()
})

// ---------------------------------------------------------------------------------------------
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

showStyle()
renderPens()
updatePaper()
