/** 接続テスト用の見本画像。白地に「InkSend 123」と書いた PNG の data URL を返す */
export const SAMPLE_TEXT = 'InkSend 123'
export const SAMPLE_EXPECT = '123'

export function sampleImage(): string {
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
  return c.toDataURL('image/png')
}
