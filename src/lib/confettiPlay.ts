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

/** 粒子的速度與重力是以每秒 60 幀調的 */
const STEP_MS = 1000 / 60

/**
 * 距離上一幀等於幾個 1/60 秒，粒子的移動量要乘上它。
 * 用固定步數的話，144Hz 螢幕上彩帶會快 2.4 倍，掉一幀就頓一下。
 * 視窗被切走再回來時最多補 3 步，避免粒子瞬間跳走。
 */
export function frameSteps(now: number, last: number): number {
  return last > 0 ? Math.min(3, Math.max(0, (now - last) / STEP_MS)) : 1
}
