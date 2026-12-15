/** Brightness of each pixel: 0 = black, 255 = white */
export interface Gray {
  data: Float32Array
  width: number
  height: number
}

export interface Tone {
  /** -100..100 */
  brightness: number
  /** -100..100 */
  contrast: number
  sharpen: boolean
}

/** Calculates the brightness that humans see. max(r, g, b) makes pure red white. */
export function toGray(rgba: Uint8ClampedArray, width: number, height: number, tone: Tone): Gray {
  const data = new Float32Array(width * height)
  const change = toneChange(tone)
  for (let i = 0; i < data.length; i++) {
    const p = i * 4
    const luma = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2]
    data[i] = change(luma)
  }
  const gray = { data, width, height }
  return tone.sharpen ? sharpen(gray) : gray
}

function toneChange({ brightness, contrast }: Tone): (value: number) => number {
  const factor = contrast >= 0 ? 1 + contrast / 50 : 1 + contrast / 100
  return (value) => clamp255((value - 128) * factor + 128 + brightness * 1.28)
}

/** Applies brightness and contrast to a color picture. */
export function adjust(rgba: Uint8ClampedArray, tone: Tone): Uint8ClampedArray {
  const change = toneChange(tone)
  return rgba.map((value, i) => (i % 4 === 3 ? value : change(value)))
}

export function sharpen({ data, width, height }: Gray): Gray {
  const out = new Float32Array(data.length)
  for (let y = 0; y < height; y++) {
    const up = Math.max(0, y - 1) * width
    const row = y * width
    const down = Math.min(height - 1, y + 1) * width
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - 1)
      const right = Math.min(width - 1, x + 1)
      out[row + x] = clamp255(
        5 * data[row + x] - data[up + x] - data[down + x] - data[row + left] - data[row + right],
      )
    }
  }
  return { data: out, width, height }
}

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v)
