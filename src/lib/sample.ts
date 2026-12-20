import { encodePng } from './png'

export const SAMPLE_TEXT = 'InkSend 123'
export const SAMPLE_EXPECT = '123'

function sampleCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = 480
  c.height = 160
  const g = c.getContext('2d')
  if (!g) throw new Error('canvas を使えません')
  g.fillStyle = '#FFFFFF'
  g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = '#1A1816'
  g.font = '600 64px sans-serif'
  g.textBaseline = 'middle'
  g.fillText(SAMPLE_TEXT, 32, c.height / 2)
  return c
}

export const sampleImage = (): string => sampleCanvas().toDataURL('image/png')
export const samplePng = (): Promise<Blob> => encodePng(sampleCanvas())
