import type { BackgroundSettings, StageCopy } from '../store/types'

export type BackgroundPreset = {
  id: string
  name: string
  /** 頁面底色 */
  base: string
  /** 疊加的徑向光暈 */
  glow: string
  /** 側邊欄/卡片用的淺色高光 */
  tint: string
}

/**
 * 背景預設。全部只用 CSS 漸變實現，不依賴圖片檔案，
 * 投到大螢幕上也不會有放大模糊的問題。
 */
export const BACKGROUND_PRESETS: BackgroundPreset[] = [
  {
    id: 'violet',
    name: '星夜紫（預設）',
    base: '#100e1f',
    glow: 'radial-gradient(ellipse at 65% 40%, #34234470, transparent 55%)',
    tint: '#34234470',
  },
  {
    id: 'champagne',
    name: '香檳金',
    base: '#141019',
    glow:
      'radial-gradient(ellipse at 30% 20%, #6a512a5c, transparent 58%), radial-gradient(ellipse at 78% 72%, #8a6d2f38, transparent 55%)',
    tint: '#6a512a5c',
  },
  {
    id: 'midnight',
    name: '深海藍',
    base: '#080d1c',
    glow:
      'radial-gradient(ellipse at 50% 30%, #1b3a6b66, transparent 60%), radial-gradient(ellipse at 20% 80%, #0f2a4a55, transparent 55%)',
    tint: '#1b3a6b66',
  },
  {
    id: 'crimson',
    name: '中國紅',
    base: '#170a0c',
    glow:
      'radial-gradient(ellipse at 60% 35%, #6d1f2659, transparent 58%), radial-gradient(ellipse at 25% 75%, #8a2c2750, transparent 55%)',
    tint: '#6d1f2659',
  },
  {
    id: 'emerald',
    name: '翡翠綠',
    base: '#08150f',
    glow:
      'radial-gradient(ellipse at 62% 38%, #1d5c4266, transparent 58%), radial-gradient(ellipse at 22% 78%, #14503a4d, transparent 55%)',
    tint: '#1d5c4266',
  },
  {
    id: 'ink',
    name: '純黑幕布',
    base: '#050508',
    glow: 'radial-gradient(ellipse at 50% 45%, #2a274055, transparent 62%)',
    tint: '#2a274055',
  },
]

export function getPreset(id: string): BackgroundPreset {
  return BACKGROUND_PRESETS.find((p) => p.id === id) ?? BACKGROUND_PRESETS[0]
}

/** 把設定拼成可直接用於 style 的 CSS 值 */
export function backgroundStyle(bg: BackgroundSettings, imageUrl?: string | null): React.CSSProperties {
  const preset = getPreset(bg.presetId)
  const layers: string[] = []
  if (imageUrl) {
    const blur = bg.imageBlur > 0 ? `blur(${bg.imageBlur}px)` : undefined
    layers.push(`${blur ? `${blur} ` : ''}url("${imageUrl}")`)
  }
  layers.push(preset.glow)
  layers.push(preset.base)

  return {
    backgroundColor: preset.base,
    backgroundImage: layers.join(', '),
    backgroundSize: imageUrl ? `cover, cover, cover` : undefined,
    backgroundPosition: imageUrl ? `center, center, center` : undefined,
    backgroundRepeat: 'no-repeat',
  }
}

export const DEFAULT_COPY: StageCopy = {
  kicker: 'ANNUAL CELEBRATION',
  year: '2026',
  title: '星耀之夜 · 好事發生',
  subtitle: '每一份同行，都值得一份幸運',
  arenaBottom: '✦ GOOD LUCK TO EVERYONE ✦',
  footerNote: '讓幸運發生，讓美好被記住。',
  footerBrand: 'LUCKY NIGHT / 2026',
}
