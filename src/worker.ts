import { toGray, type Tone } from './core/image'
import { spiral } from './core/spiral'
import { squiggles, type SquiggleParams } from './core/squiggle'

export type RasterStyle = 'original' | 'squares' | 'spiral'

export interface Job {
  rgba: Uint8ClampedArray
  width: number
  height: number
  tone: Tone
  style: RasterStyle
  params: Omit<SquiggleParams, 'variant'>
  spiralSpacingMm: number
  /** Size of the drawing in mm, centered on 0/0 */
  widthMm: number
  heightMm: number
}

export type WorkerMessage =
  | { type: 'reference'; gray: Uint8ClampedArray; width: number; height: number }
  /**
   * `points` contains all polylines in mm. `lengths` gives the points of each polyline.
   * `tones` gives one color for each line.
   */
  | { type: 'strokes'; points: Float32Array; lengths: number[]; tones: number[]; progress: number; done: boolean }

const post = (message: WorkerMessage, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(message, transfer)

self.onmessage = (event: MessageEvent<Job>) => {
  const job = event.data
  const gray = toGray(job.rgba, job.width, job.height, job.tone)
  post({ type: 'reference', gray: Uint8ClampedArray.from(gray.data), width: gray.width, height: gray.height })

  const strokes =
    job.style === 'spiral'
      ? spiral(gray, { pxPerMm: job.params.pxPerMm, penWidthMm: job.params.penWidthMm, spacingMm: job.spiralSpacingMm })
      : squiggles(gray, { ...job.params, variant: job.style })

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
