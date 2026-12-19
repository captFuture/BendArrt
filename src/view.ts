import type { Drawing } from './core/drawing'
import type { Box } from './core/text'

/** Objects that the user can move with the mouse, for example texts */
export interface Movable {
  /** Index of the object at this point (mm), or -1 */
  find(x: number, y: number): number
  box(index: number): Box
  lines(index: number): number[][]
  /** Changes a movement, for example to snap to the center */
  adjust(index: number, dx: number, dy: number): [number, number]
  moved(index: number, dx: number, dy: number): void
}

export interface Scene {
  drawing: Drawing
  /** The pen of each line. The length is the number of visible lines. */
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

/** Paper preview with zoom and pan. It shows the true line width and colors. */
export class PaperView {
  private ctx: CanvasRenderingContext2D
  private scale = 1
  private x = 0
  private y = 0
  private fitted = true
  private job = 0
  private drawnTo = 0
  private settle = 0
  private drag: { index: number; x: number; y: number; dx: number; dy: number; picture: HTMLCanvasElement } | null =
    null

  constructor(
    private canvas: HTMLCanvasElement,
    private scene: () => Scene,
    private movable?: Movable,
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
      const [x, y] = this.toMm(e)
      const index = pointers.size || this.scene().showReference ? -1 : (this.movable?.find(x, y) ?? -1)
      if (index >= 0) this.drag = { index, x, y, dx: 0, dy: 0, picture: this.copy() }
      else pointers.set(e.pointerId, e)
    })
    canvas.addEventListener('pointermove', (e) => {
      if (this.drag) return this.dragTo(e)
      const before = pointers.get(e.pointerId)
      if (!before) {
        const [x, y] = this.toMm(e)
        const over = !this.scene().showReference && (this.movable?.find(x, y) ?? -1) >= 0
        canvas.style.cursor = over ? 'move' : ''
        return
      }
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
      canvas.addEventListener(type, (e) => {
        pointers.delete(e.pointerId)
        const drag = this.drag
        if (!drag) return
        this.drag = null
        if (type === 'pointerup' && (drag.dx || drag.dy)) this.movable!.moved(drag.index, drag.dx, drag.dy)
        else this.redraw()
      })
    }
    canvas.addEventListener('dblclick', () => this.fit())
  }

  /** Point on the paper in mm */
  private toMm(e: MouseEvent): [number, number] {
    const box = this.canvas.getBoundingClientRect()
    return [(e.clientX - box.left - this.x) / this.scale, (e.clientY - box.top - this.y) / this.scale]
  }

  private copy() {
    const copy = document.createElement('canvas')
    copy.width = this.canvas.width
    copy.height = this.canvas.height
    copy.getContext('2d')!.drawImage(this.canvas, 0, 0)
    return copy
  }

  /** Shows the moved object above the old picture. The app draws all again after the movement. */
  private dragTo(e: PointerEvent) {
    const drag = this.drag!
    const movable = this.movable!
    const [x, y] = this.toMm(e)
    ;[drag.dx, drag.dy] = movable.adjust(drag.index, x - drag.x, y - drag.y)
    this.clear()
    this.ctx.drawImage(drag.picture, 0, 0)
    this.toPaper()
    const ctx = this.ctx
    ctx.translate(drag.dx, drag.dy)
    ctx.strokeStyle = '#b80e3a'
    ctx.lineWidth = Math.max(this.scene().penWidth, 1.5 / this.scale)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    for (const line of movable.lines(drag.index)) {
      ctx.moveTo(line[0], line[1])
      for (let i = 2; i < line.length; i += 2) ctx.lineTo(line[i], line[i + 1])
    }
    ctx.stroke()
    const b = movable.box(drag.index)
    ctx.lineWidth = 1 / this.scale
    ctx.setLineDash([4 / this.scale, 4 / this.scale])
    ctx.strokeRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1)
    ctx.setLineDash([])
  }

  fit() {
    const { paperWidth, paperHeight } = this.scene()
    const w = this.canvas.clientWidth
    const h = this.canvas.clientHeight
    const top = 64 // toolbar
    const bottom = 20
    this.scale = Math.max(0.01, Math.min((w - 40) / paperWidth, (h - top - bottom) / paperHeight))
    this.x = w / 2
    this.y = (h + top - bottom) / 2
    this.fitted = true
    this.redraw()
  }

  zoomLevel() {
    return this.scale
  }

  zoomCenter(factor: number) {
    this.zoom(factor, this.canvas.clientWidth / 2, this.canvas.clientHeight / 2)
  }

  private zoom(factor: number, cx: number, cy: number) {
    const next = Math.max(0.1, Math.min(40, this.scale * factor))
    const f = next / this.scale
    this.transform(f, cx - cx * f, cy - cy * f)
  }

  /** Moves the current picture immediately. Draws it again when the movement stops. */
  private transform(f: number, dx: number, dy: number) {
    this.job++
    this.fitted = false
    this.scale *= f
    this.x = this.x * f + dx
    this.y = this.y * f + dy
    const r = devicePixelRatio
    const copy = this.copy()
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

  /** Draws the new lines in small groups. Thus the page continues to respond. */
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
    // With short paths, crossed lines become darker, as with real ink.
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

/** The first pen (highest number) draws the frame. */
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

/** Makes a picture of the full drawing. A very large picture gets a lower resolution. */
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
