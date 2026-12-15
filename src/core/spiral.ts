import { grayTone } from './drawing'
import type { Gray } from './image'
import type { Stroke } from './squiggle'

/**
 * Style "Spiral". This is a port of PFM_spiral.pde, from github.com/krummrey/SpiralFromImage.
 * One spiral starts at the center. The zigzag is wider where the picture is darker.
 */
export interface SpiralParams {
  pxPerMm: number
  penWidthMm: number
  /** Distance between two turns */
  spacingMm: number
  /** Color of each pixel. Without it, the lines get the brightness. */
  colorAt?: (pixel: number) => number
}

/** The pen does not draw areas that are brighter than this. */
const WHITE = 240
/** Size of one brightness step. Large steps prevent very short lines. */
const TONE_STEP = 16

export function* spiral(gray: Gray, p: SpiralParams): Generator<Stroke> {
  const { data, width, height } = gray
  const spacing = Math.max(1, p.spacingMm * p.pxPerMm)
  // Half a zigzag is narrower than the pen. Thus the lines cover dark areas.
  const step = Math.max(0.5, p.penWidthMm * 0.8 * p.pxPerMm)
  const cx = width / 2
  const cy = height / 2
  const endRadius = Math.hypot(cx, cy)

  let angle = 0
  let radius = spacing / 2
  let last: [number, number] | null = null
  let stroke: number[] = []
  let tone = -1
  let yielded = 0

  const advance = () => {
    const delta = step / radius
    angle += delta
    radius += (spacing * delta) / (2 * Math.PI)
  }
  const point = (r: number): [number, number] => [cx + r * Math.cos(angle), cy - r * Math.sin(angle)]

  while (radius < endRadius) {
    advance()
    const [x, y] = point(radius)
    const inside = x >= 0 && y >= 0 && x < width && y < height
    const pixel = Math.floor(y) * width + Math.floor(x)
    const brightness = inside ? data[pixel] : 255
    const amplitude = ((255 - brightness) / 255) * (spacing / 2)
    const a = point(radius + amplitude)
    advance()
    const b = point(radius - amplitude)

    const down = brightness < WHITE
    const step = Math.min(255, Math.floor(brightness / TONE_STEP) * TONE_STEP + TONE_STEP / 2)
    const t = p.colorAt && down ? p.colorAt(pixel) : grayTone(step)
    if (stroke.length && (!down || t !== tone)) {
      yield { points: stroke, tone, progress: radius / endRadius }
      yielded++
      stroke = []
    }
    if (down) {
      if (!stroke.length && last) stroke.push(...last)
      stroke.push(...a, ...b)
      tone = t
    }
    last = b
  }
  if (stroke.length > 2) yield { points: stroke, tone, progress: 1 }
  else if (yielded) yield { points: [], tone: 0, progress: 1 }
}
