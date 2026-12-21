import { drawBorder, drawLines, type Scene } from './view'

export interface VideoOptions {
  /** Time of the whole drawing in seconds */
  seconds: number
  /** Pixels of the longer side of the video */
  size: number
  /** Seconds that the finished drawing stays visible */
  hold: number
  fps: number
  /** Gets 0..1 */
  onProgress: (done: number) => void
  signal: AbortSignal
}

export const VIDEO_TYPES = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']

/** The first format that this browser can record, or null */
export function videoType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null
  return VIDEO_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null
}

/**
 * Records the drawing as video, in the order of the machine (pen by pen).
 * The pen moves with constant speed, thus the time of a line follows its length.
 * `scene` must contain the lines in drawing order. The recording runs in real time.
 */
export async function recordVideo(scene: Scene, opt: VideoOptions): Promise<{ blob: Blob; extension: string }> {
  const type = videoType()
  if (!type) throw new Error('MediaRecorder')

  const { coords } = scene.drawing
  const count = scene.segmentPens.length
  const total = new Float64Array(count + 1)
  for (let i = 0; i < count; i++) {
    total[i + 1] = total[i] + Math.hypot(coords[i * 4 + 2] - coords[i * 4], coords[i * 4 + 3] - coords[i * 4 + 1])
  }
  const length = total[count] || 1

  const px = opt.size / Math.max(scene.paperWidth, scene.paperHeight)
  // Even sizes, as the video encoders require.
  const width = Math.round((scene.paperWidth * px) / 2) * 2
  const height = Math.round((scene.paperHeight * px) / 2) * 2
  const toPaper = (ctx: CanvasRenderingContext2D) =>
    ctx.setTransform(width / scene.paperWidth, 0, 0, height / scene.paperHeight, width / 2, height / 2)

  // The lines stay on `ink`. `frame` shows the ink and the pen.
  const ink = document.createElement('canvas')
  ink.width = width
  ink.height = height
  const inkCtx = ink.getContext('2d')!
  inkCtx.fillStyle = '#fff'
  inkCtx.fillRect(0, 0, width, height)
  toPaper(inkCtx)
  drawBorder(inkCtx, scene)
  const lines: Scene = { ...scene, hidden: scene.hidden.map(() => false) }

  const frame = document.createElement('canvas')
  frame.width = width
  frame.height = height
  const ctx = frame.getContext('2d')!

  const show = (drawn: number, x: number, y: number) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(ink, 0, 0)
    if (drawn >= count) return
    toPaper(ctx)
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
    ctx.fillStyle = '#ce1041'
    ctx.beginPath()
    ctx.arc(x, y, Math.max(1.6, 5 / px), 0, Math.PI * 2)
    ctx.fill()
  }
  show(0, coords[0], coords[1])

  const recorder = new MediaRecorder(frame.captureStream(opt.fps), {
    mimeType: type,
    videoBitsPerSecond: Math.round(width * height * opt.fps * 0.15),
  })
  const chunks: Blob[] = []
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data)
  const finished = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve()
    recorder.onerror = () => reject(new Error('MediaRecorder'))
  })
  recorder.start(500)

  let drawn = 0
  const start = performance.now()
  try {
    await new Promise<void>((resolve, reject) => {
      const step = (now: number) => {
        if (opt.signal.aborted) return reject(new DOMException('Stopped', 'AbortError'))
        const elapsed = (now - start) / 1000
        const share = Math.min(1, elapsed / opt.seconds)
        // First line that ends after the wanted length
        const wanted = share * length
        let lo = drawn
        let hi = count
        while (lo < hi) {
          const mid = (lo + hi) >> 1
          if (total[mid + 1] < wanted) lo = mid + 1
          else hi = mid
        }
        const to = share >= 1 ? count : Math.min(count, lo + 1)
        if (to > drawn) {
          toPaper(inkCtx)
          drawLines(inkCtx, lines, drawn, to)
          drawn = to
        }
        // The pen moves along the current line.
        const k = Math.min(drawn, count - 1)
        const part = drawn >= count ? 1 : Math.min(1, Math.max(0, (wanted - total[k]) / (total[k + 1] - total[k] || 1)))
        const x = coords[k * 4] + (coords[k * 4 + 2] - coords[k * 4]) * part
        const y = coords[k * 4 + 1] + (coords[k * 4 + 3] - coords[k * 4 + 1]) * part
        show(drawn, x, y)
        opt.onProgress(share)
        if (share >= 1) resolve()
        else requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    })
    // The last picture stays visible for a moment.
    // The canvas must change, otherwise the recorder adds no new frames.
    const end = performance.now() + opt.hold * 1000
    await new Promise<void>((resolve) => {
      const wait = () => {
        show(count, 0, 0)
        if (performance.now() < end && !opt.signal.aborted) requestAnimationFrame(wait)
        else resolve()
      }
      wait()
    })
  } finally {
    if (recorder.state !== 'inactive') recorder.stop()
    for (const track of (recorder.stream as MediaStream).getTracks()) track.stop()
  }
  await finished
  return { blob: new Blob(chunks, { type: recorder.mimeType }), extension: type.startsWith('video/mp4') ? 'mp4' : 'webm' }
}
