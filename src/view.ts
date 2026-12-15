import type { Drawing } from './core/drawing'

export interface Scene {
  drawing: Drawing
  /** One pen per shown line; its length is the number of lines shown */
  segmentPens: Uint8Array
  colors: string[]
  hidden: boolean[]
  paperWidth: number
  paperHeight: number
  margin: number
  penWidth: number
  border: boolean
  reference: HTMLCanvasElement | null
  showReference: boolean
}

const SEGMENTS_PER_FRAME = 25000

/** Paper preview with zoom and pan. Lines are drawn in their real width and colors. */
export class PaperView {
  private ctx: CanvasRenderingContext2D
  private scale = 1
  private x = 0
  private y = 0
  private fitted = true
  private job = 0
  private drawnTo = 0
  private settle = 0

  constructor(
    private canvas: HTMLCanvasElement,
    private scene: () => Scene,
  ) {
    this.ctx = canvas.getContext('2d')!
    new ResizeObserver(() => this.resize()).observe(canvas)

    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        const box = canvas.getBoundingClientRect()
        this.zoom(Math.exp(-e.deltaY * 0.0015), e.clientX - box.left, e.clientY - box.top)
      },
      { passive: false },
    )

    const pointers = new Map<number, PointerEvent>()
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId)
      pointers.set(e.pointerId, e)
    })
    canvas.addEventListener('pointermove', (e) => {
      const before = pointers.get(e.pointerId)
      if (!before) return
      const other = [...pointers.values()].find((p) => p.pointerId !== e.pointerId)
      pointers.set(e.pointerId, e)
      if (other) {
        const distance = (p: PointerEvent) => Math.hypot(p.clientX - other.clientX, p.clientY - other.clientY)
        const box = canvas.getBoundingClientRect()
        this.zoom(
          distance(e) / Math.max(1, distance(before)),
          (e.clientX + other.clientX) / 2 - box.left,
          (e.clientY + other.clientY) / 2 - box.top,
        )
      } else {
        this.transform(1, e.clientX - before.clientX, e.clientY - before.clientY)
      }
    })
    for (const type of ['pointerup', 'pointercancel'] as const) {
      canvas.addEventListener(type, (e) => pointers.delete(e.pointerId))
    }
    canvas.addEventListener('dblclick', () => this.fit())
  }

  fit() {
    const { paperWidth, paperHeight } = this.scene()
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    const top = 64 // room for the toolbar
    const bottom = 20
    this.scale = Math.max(0.01, Math.min((w - 40) / paperWidth, (h - top - bottom) / paperHeight))
    this.x = w / 2
    this.y = (h + top - bottom) / 2
    this.fitted = true
    this.redraw()
  }

  zoomCenter(factor: number) {
    this.zoom(factor, this.canvas.clientWidth / 2, this.canvas.clientHeight / 2)
  }

  private zoom(factor: number, cx: number, cy: number) {
    const next = Math.max(0.1, Math.min(40, this.scale * factor))
    const f = next / this.scale
    this.transform(f, cx - cx * f, cy - cy * f)
  }

  /** Moves the current picture at once and draws it sharp again when the gesture ends. */
  private transform(f: number, dx: number, dy: number) {
    this.job++
    this.fitted = false
    this.scale *= f
    this.x = this.x * f + dx
    this.y = this.y * f + dy
    const r = devicePixelRatio
    const copy = document.createElement('canvas')
    copy.width = this.canvas.width
    copy.height = this.canvas.height
    copy.getContext('2d')!.drawImage(this.canvas, 0, 0)
    this.clear()
    this.ctx.drawImage(copy, dx * r, dy * r, copy.width * f, copy.height * f)
    clearTimeout(this.settle)
    this.settle = window.setTimeout(() => this.redraw(), 140)
  }

  private resize() {
    const r = devicePixelRatio
    const w = Math.round(this.canvas.clientWidth * r)
    const h = Math.round(this.canvas.clientHeight * r)
    if (!w || !h || (this.canvas.width === w && this.canvas.height === h)) return
    this.canvas.width = w
    this.canvas.height = h
    if (this.fitted) this.fit()
    else this.redraw()
  }

  private clear() {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0)
    this.ctx.globalCompositeOperation = 'source-over'
    this.ctx.globalAlpha = 1
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
  }

  redraw() {
    clearTimeout(this.settle)
    const s = this.scene()
    const ctx = this.ctx
    this.job++
    this.drawnTo = 0
    this.clear()
    this.toPaper()
    ctx.fillStyle = '#fff'
    ctx.fillRect(-s.paperWidth / 2, -s.paperHeight / 2, s.paperWidth, s.paperHeight)
    if (s.showReference) {
      const w = s.paperWidth - 2 * s.margin
      const h = s.paperHeight - 2 * s.margin
      if (s.reference) ctx.drawImage(s.reference, -w / 2, -h / 2, w, h)
      return
    }
    drawBorder(ctx, s)
    this.continue()
  }

  /** Draws the lines that were added since the last call, in slices to keep the page responsive. */
  continue() {
    const job = ++this.job
    const step = () => {
      const s = this.scene()
      if (job !== this.job || s.showReference) return
      const to = Math.min(s.segmentPens.length, this.drawnTo + SEGMENTS_PER_FRAME)
      this.toPaper()
      drawLines(this.ctx, s, this.drawnTo, to)
      this.drawnTo = to
      if (to < s.segmentPens.length) requestAnimationFrame(step)
    }
    step()
  }

  private toPaper() {
    const r = devicePixelRatio
    this.ctx.setTransform(this.scale * r, 0, 0, this.scale * r, this.x * r, this.y * r)
  }
}

export function drawLines(ctx: CanvasRenderingContext2D, s: Scene, from: number, to: number) {
  const c = s.drawing.coords
  ctx.globalCompositeOperation = 'multiply'
  ctx.globalAlpha = 0.85
  ctx.lineWidth = s.penWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  let i = from
  while (i < to) {
    const pen = s.segmentPens[i]
    // Short paths, so that strokes crossing each other get darker like real ink
    const end = Math.min(to, i + 60)
    ctx.beginPath()
    let j = i
    for (; j < end && s.segmentPens[j] === pen; j++) {
      const at = j * 4
      if (j === i || c[at] !== c[at - 2] || c[at + 1] !== c[at - 1]) ctx.moveTo(c[at], c[at + 1])
      ctx.lineTo(c[at + 2], c[at + 3])
    }
    i = j
    if (s.hidden[pen]) continue
    ctx.strokeStyle = s.colors[pen]
    ctx.stroke()
  }
}

/** The frame is drawn with the first pen on the machine: the highest pen number. */
export function drawBorder(ctx: CanvasRenderingContext2D, s: Scene) {
  if (!s.border || !s.segmentPens.length) return
  let first = 0
  for (const pen of s.segmentPens) if (pen > first) first = pen
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.strokeStyle = s.colors[first]
  ctx.lineWidth = s.penWidth
  ctx.strokeRect(-s.paperWidth / 2, -s.paperHeight / 2, s.paperWidth, s.paperHeight)
}

/** The whole drawing as a picture, `pxPerMm` sharp (smaller if the picture would get too big). */
export function renderPng(s: Scene, pxPerMm: number): Promise<Blob> {
  const scale = Math.min(pxPerMm, 8000 / Math.max(s.paperWidth, s.paperHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(s.paperWidth * scale)
  canvas.height = Math.round(s.paperHeight * scale)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.setTransform(scale, 0, 0, scale, canvas.width / 2, canvas.height / 2)
  drawBorder(ctx, s)
  drawLines(ctx, { ...s, hidden: s.hidden.map(() => false) }, 0, s.segmentPens.length)
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG'))), 'image/png'),
  )
}
