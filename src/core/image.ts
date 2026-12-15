/** Brightness image, 0 = black, 255 = white. */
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

/**
 * Perceived brightness. (HexaBotArt used max(r,g,b), which treated pure red as white.)
 */
export function toGray(rgba: Uint8ClampedArray, width: number, height: number, tone: Tone): Gray {
  const data = new Float32Array(width * height)
  const factor = tone.contrast >= 0 ? 1 + tone.contrast / 50 : 1 + tone.contrast / 100
  const offset = tone.brightness * 1.28
  for (let i = 0; i < data.length; i++) {
    const p = i * 4
    const luma = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2]
    data[i] = clamp255((luma - 128) * factor + 128 + offset)
  }
  const gray = { data, width, height }
  return tone.sharpen ? sharpen(gray) : gray
}

function sharpen({ data, width, height }: Gray): Gray {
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
