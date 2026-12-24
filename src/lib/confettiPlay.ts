/**
 * 這次要不要放彩帶。
 *
 * 每次揭曉（fireKey 加一）只放一次。彩帶元件重新整理的原因不只有揭曉——
 * 背景影片開關、彩帶設定切換也會——所以要記住放過哪一次，否則上一輪的彩帶會在
 * 開始滾動或回到待機時重播。
 */
export function shouldPlayConfetti({
  fireKey,
  playedKey,
  enabled,
  reducedMotion,
}: {
  /** 目前是第幾次揭曉；0 代表還沒有 */
  fireKey: number
  /** 上一次放的是第幾次揭曉 */
  playedKey: number
  enabled: boolean
  /** 系統設定要求減少動態效果 */
  reducedMotion: boolean
}): boolean {
  return enabled && !reducedMotion && fireKey > 0 && fireKey !== playedKey
}
