import type { Prize, PrizeEffectConfig, PrizeEffectTheme, PrizeVideoMode } from '../store/types'
import type { ConfettiTier } from '../components/Confetti'

export const BUILTIN_EFFECT_VIDEOS: Record<PrizeEffectTheme, { intro: string; bg: string }> = {
  gold: {
    intro: './effects/first-intro.webm',
    bg: './effects/first-bg.webm',
  },
  crimson: {
    intro: './effects/grand-intro.webm',
    bg: './effects/grand-bg.webm',
  },
}

/** 按獎項名稱識別預設特效檔位 */
export function defaultTierOfPrizeName(name: string): ConfettiTier {
  const text = (name || '').trim()
  if (/特等[獎奖]|終極大獎|终极大奖|至尊[獎奖]/.test(text)) return 'grand'
  if (/一等[獎奖]/.test(text)) return 'first'
  return 'normal'
}

/** 構造某獎項的預設影片特效配置：特等獎預設紅金影片，一等獎預設金色影片，其餘預設關閉 */
export function defaultPrizeEffect(name: string): PrizeEffectConfig {
  const tier = defaultTierOfPrizeName(name)
  const autoOn = tier === 'grand' || tier === 'first'
  const theme: PrizeEffectTheme = tier === 'grand' ? 'crimson' : 'gold'
  return {
    videoEnabled: autoOn,
    introMode: autoOn ? 'builtin' : 'none',
    bgMode: autoOn ? 'builtin' : 'none',
    theme,
    introAssetId: null,
    introName: '',
    bgAssetId: null,
    bgName: '',
    muted: true,
  }
}

function validMode(value: unknown, fallback: PrizeVideoMode): PrizeVideoMode {
  return value === 'builtin' || value === 'custom' || value === 'none' ? value : fallback
}

/** 將可能殘缺或舊版本的獎項 effect 正規化為完整配置 */
export function resolvePrizeEffect(prize: Pick<Prize, 'name' | 'effect'>): PrizeEffectConfig {
  const base = defaultPrizeEffect(prize.name)
  const raw = prize.effect
  if (!raw || typeof raw !== 'object') return base
  return {
    videoEnabled: typeof raw.videoEnabled === 'boolean' ? raw.videoEnabled : base.videoEnabled,
    introMode: validMode(raw.introMode, base.introMode),
    bgMode: validMode(raw.bgMode, base.bgMode),
    theme: raw.theme === 'crimson' || raw.theme === 'gold' ? raw.theme : base.theme,
    introAssetId: typeof raw.introAssetId === 'string' && raw.introAssetId ? raw.introAssetId : null,
    introName: typeof raw.introName === 'string' ? raw.introName : '',
    bgAssetId: typeof raw.bgAssetId === 'string' && raw.bgAssetId ? raw.bgAssetId : null,
    bgName: typeof raw.bgName === 'string' ? raw.bgName : '',
    muted: typeof raw.muted === 'boolean' ? raw.muted : true,
  }
}

/** 推導該獎項在大螢幕上的視覺檔位（驅動禮炮/煙花配色與中獎加冕框） */
export function effectivePrizeTier(prize: Pick<Prize, 'name' | 'effect'>): ConfettiTier {
  const eff = resolvePrizeEffect(prize)
  const byName = defaultTierOfPrizeName(prize.name)
  if (!eff.videoEnabled) return byName
  if (eff.theme === 'crimson') return 'grand'
  if (eff.theme === 'gold') return 'first'
  return byName
}
