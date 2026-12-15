import { matchColors, matchPreview } from './core/colors'
import { toGray, type Tone } from './core/image'
import { spiral } from './core/spiral'
import { squiggles, type SquiggleParams, type Stroke } from './core/squiggle'

export type RasterStyle = 'original' | 'squares' | 'spiral'

export interface Job {
  rgba: Uint8ClampedArray
  width: number
  height: number
  tone: Tone
  style: RasterStyle
  /** Colors of the pens, if the picture color selects the pen */
  penColors?: string[]
  params: Omit<SquiggleParams, 'variant' | 'region'>
  spiralSpacingMm: number
  /** Size of the drawing in mm, centered on 0/0 */
  widthMm: number
  heightMm: number
}

export type WorkerMessage =
  | { type: 'reference'; rgba: Uint8ClampedArray; width: number; height: number }
  /**
   * `points` contains all polylines in mm. `lengths` gives the points of each polyline.
   * `tones` gives one color for each line.
   */
  | { type: 'strokes'; points: Float32Array; lengths: number[]; tones: number[]; progress: number; done: boolean }

const post = (message: WorkerMessage, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(message, transfer)

function showReference(job: Job, rgba: Uint8ClampedArray) {
  post({ type: 'reference', rgba, width: job.width, height: job.height })
}

const spiralParams = ({ params, spiralSpacingMm }: Job) => ({
  pxPerMm: params.pxPerMm,
  penWidthMm: params.penWidthMm,
  spacingMm: spiralSpacingMm,
})

function brightnessStrokes(job: Job): Iterable<Stroke> {
  const gray = toGray(job.rgba, job.width, job.height, job.tone)
  showReference(job, new Uint8ClampedArray(gray.data.length * 4).map((_, i) => (i % 4 === 3 ? 255 : gray.data[i >> 2])))
  return job.style === 'spiral'
    ? spiral(gray, spiralParams(job))
    : squiggles(gray, { ...job.params, variant: job.style })
}

function colorStrokes(job: Job, penColors: string[]): Iterable<Stroke> {
  const match = matchColors(job.rgba, job.width, job.height, job.tone, penColors)
  showReference(job, matchPreview(match, penColors))
  const { pens, gray } = match
  const colors = penColors.map((color) => parseInt(color.slice(1, 7), 16))
  if (job.style === 'spiral') {
    return spiral(gray, { ...spiralParams(job), colorAt: (pixel) => colors[pens[pixel]] })
  }
  const variant = job.style
  return together(
    colors.map((color, pen) =>
      squiggles({ ...gray, data: gray.data.slice() }, { ...job.params, variant, region: { pens, pen, color } }),
    ),
  )
}

/** Draws with all pens at the same time. Thus a partial drawing contains all colors. */
function* together(drawings: Generator<Stroke>[]): Generator<Stroke> {
  const active = drawings.map((strokes) => ({ strokes, progress: 0 }))
  while (active.length) {
    const next = active.reduce((a, b) => (b.progress < a.progress ? b : a))
    const { value, done } = next.strokes.next()
    if (done) {
      active.splice(active.indexOf(next), 1)
      continue
    }
    next.progress = value.progress
    yield { ...value, progress: Math.min(...active.map((a) => a.progress)) }
  }
}

self.onmessage = (event: MessageEvent<Job>) => {
  const job = event.data
  const strokes = job.penColors ? colorStrokes(job, job.penColors) : brightnessStrokes(job)

  const sx = job.widthMm / job.width
  const sy = job.heightMm / job.height
  let points: number[] = []
  let lengths: number[] = []
  let tones: number[] = []
  let progress = 0
  let last = performance.now()
  const flush = (done: boolean) => {
    const packed = Float32Array.from(points)
    post({ type: 'strokes', points: packed, lengths, tones, progress, done }, [packed.buffer])
    points = []
    lengths = []
    tones = []
    last = performance.now()
  }
  for (const stroke of strokes) {
    for (let i = 0; i < stroke.points.length; i += 2) {
      points.push(
        (stroke.points[i] + 0.5) * sx - job.widthMm / 2,
        (stroke.points[i + 1] + 0.5) * sy - job.heightMm / 2,
      )
    }
    lengths.push(stroke.points.length / 2)
    for (let i = 0; i + 1 < stroke.points.length / 2; i++) {
      tones.push(typeof stroke.tone === 'number' ? stroke.tone : stroke.tone[i])
    }
    progress = stroke.progress
    if (performance.now() - last > 120) flush(false)
  }
  flush(true)
}
