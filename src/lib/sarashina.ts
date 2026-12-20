import { encodePng } from './png'
import type { Bg } from './settings'

const MIN_PIXELS = 50_176
const MAX_PIXELS = 2_304_000
const MAX_RATIO = 200

export function imageLayout(sourceWidth: number, sourceHeight: number) {
  // Pad the short side first so very narrow selections fit without being stretched.
  let width = Math.max(sourceWidth, Math.ceil(sourceHeight / MAX_RATIO))
  let height = Math.max(sourceHeight, Math.ceil(sourceWidth / MAX_RATIO))
  const pixels = width * height
  if (pixels < MIN_PIXELS) {
    const pad = Math.sqrt(MIN_PIXELS / pixels)
    width = Math.ceil(width * pad)
    height = Math.ceil(height * pad)
  } else if (pixels > MAX_PIXELS) {
    const shrink = Math.sqrt(MAX_PIXELS / pixels)
    width = Math.floor(width * shrink)
    height = Math.floor(height * shrink)
    // Rounding can make the aspect ratio exceed the limit by a fraction again.
    width = Math.min(width, height * MAX_RATIO)
    height = Math.min(height, width * MAX_RATIO)
  }

  const scale = Math.min(1, width / sourceWidth, height / sourceHeight)
  return {
    width, height,
    drawWidth: Math.max(1, Math.round(sourceWidth * scale)),
    drawHeight: Math.max(1, Math.round(sourceHeight * scale)),
  }
}

export async function prepareSarashinaPng(png: Blob, bg: Bg): Promise<Blob> {
  const image = await createImageBitmap(png)
  try {
    const layout = imageLayout(image.width, image.height)
    if (bg === 'transparent' && layout.width === image.width && layout.height === image.height) return png
    const canvas = document.createElement('canvas')
    canvas.width = layout.width
    canvas.height = layout.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('画像を作れませんでした')
    if (bg === 'white') {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, layout.width, layout.height)
    }
    const x = Math.floor((layout.width - layout.drawWidth) / 2)
    const y = Math.floor((layout.height - layout.drawHeight) / 2)
    ctx.drawImage(image, x, y, layout.drawWidth, layout.drawHeight)
    return encodePng(canvas)
  } finally {
    image.close()
  }
}
