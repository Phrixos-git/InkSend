import { describe, expect, it } from 'vitest'
import { imageLayout } from './sarashina'

describe('Sarashina image sizing', () => {
  it('keeps images on the exact supported boundaries', () => {
    for (const [width, height] of [[224, 224], [1920, 1200], [4000, 20]]) {
      expect(imageLayout(width, height)).toEqual({ width, height, drawWidth: width, drawHeight: height })
    }
  })

  it('adds padding to small and very narrow images without enlarging their contents', () => {
    expect(imageLayout(1, 1)).toEqual({ width: 224, height: 224, drawWidth: 1, drawHeight: 1 })
    expect(imageLayout(2, 5000)).toEqual({ width: 25, height: 5000, drawWidth: 2, drawHeight: 5000 })
  })

  it('shrinks oversized images with their proportions intact', () => {
    expect(imageLayout(3840, 2400)).toEqual({ width: 1920, height: 1200, drawWidth: 1920, drawHeight: 1200 })
    const image = imageLayout(32768, 90)
    expect(image.width * image.height).toBeLessThanOrEqual(2_304_000)
    expect(image.width).toBeLessThanOrEqual(200 * image.height)
    expect(image.drawWidth / image.drawHeight).toBeCloseTo(32768 / 90, -1)
  })
})
