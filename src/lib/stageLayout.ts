/**
 * 大螢幕中獎名單 / 席位牆的 2D 自適應分行與分頁求解器。
 *
 * 核心原則：按「實測螢幕寬高 + 人數」自動選擇最優行數與列數，確保每張中獎卡儘可能大且清晰可見：
 * 1. 列舉所有均衡行數（cols = ceil(count / rows)），在實測 (width, height) 雙約束下求最大頭像直徑，
 *    自動適配橫向畫面 / 直向畫面 / 720p / 900p / 1080p / 2K / 4K，杜絕 6+1 / 9+1 孤兒尾行；
 * 2. 全螢幕中獎名單模式（mode: 'showcase'）大幅放開上限並設定投影級最小可讀直徑（82~96px）：
 *    常規人數（1~50 人）一個畫面鋪滿最大化展示；超大名單一個畫面放不下可讀尺寸時，
 *    自動均衡分頁（如 60 人 → 30+30 兩頁，每頁同樣大字號，不把名字壓成小螞蟻、也不用拉捲軸）；
 * 3. 舞台內部模式（mode: 'stage'）保留緊湊備援，極端人數時頂部對齊滾動不裁切首行。
 */

export type StageWallMode = 'stage' | 'showcase'

export interface StageWallLayoutInput {
  /** 目前展示的卡片總數（揭曉人數 / 歷史回看人數 / 待機席位數） */
  count: number
  /** 席位視口實測寬度（px） */
  width: number
  /** 席位視口實測高度（px） */
  height: number
  /** 是否處於揭曉態或已抽完獎項回看態 */
  isWinners: boolean
  /** 是否處於特等獎揭曉態（卡片上方有 ✦ 裝飾，需要額外頂部淨空） */
  isGrandDone?: boolean
  /** 展示場景：stage（常規舞台內部）或 showcase（抽中後全螢幕名單幕布） */
  mode?: StageWallMode
  /** 卡片下方是否要多顯示獎品名稱（多種獎品），預留兩行高度 */
  hasGift?: boolean
  /** 名單沒有工號時傳 false：一律不留工號那一行 */
  showId?: boolean
}

export interface StageWallLayout {
  cols: number
  rows: number
  /** 每頁最多展示人數；單頁全部放下時等於 count */
  perPage: number
  /** 總頁數（全螢幕布超大容量時自動均衡分頁，常規人數恆為 1） */
  pageCount: number
  avatarSize: number
  cardWidth: number
  gapX: number
  gapY: number
  deptFontSize: number
  idFontSize: number
  giftFontSize: number
  deptMarginTop: number
  /** 約束 .name-wall 最大寬度以按最優 cols 折行（flex-wrap 下末行自動居中） */
  wallMaxWidth: number
  /** 1~3 人揭曉英雄態或高密度緊湊態時隱藏工號，為頭像與部門名讓出空間 */
  hideId: boolean
  /** 僅 stage 模式下極端多人數備援開啟縱向滾動；showcase 模式優先走均衡分頁 */
  scrollable: boolean
}

const STAGE_MIN_AVATAR = 52
const COMPACT_TRIGGER_AVATAR = 74

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/** 根據螢幕尺寸返回全螢幕名單的最小可讀頭像直徑，確保後排也能看清 */
export function showcaseMinAvatarFor(width: number, height: number): number {
  if (width >= 1500 && height >= 680) return 96
  if (width >= 1000 && height >= 460) return 82
  return 66
}

/** 按人數與展示模式給出美學上限，避免留白過多又不過度誇張 */
function maxAvatarCap(count: number, isWinners: boolean, mode: StageWallMode): number {
  if (mode === 'showcase') {
    if (count <= 1) return 420
    if (count === 2) return 340
    if (count === 3) return 300
    if (count <= 6) return 260
    if (count <= 12) return 240
    if (count <= 20) return 200
    if (count <= 36) return 170
    return 140
  }
  if (count <= 1) return isWinners ? 320 : 220
  if (count === 2) return isWinners ? 250 : 200
  if (count === 3) return isWinners ? 220 : 185
  if (count <= 6) return 200
  if (count <= 12) return 175
  if (count <= 20) return 150
  if (count <= 36) return 126
  return 104
}

function measureCardMetrics(
  d: number,
  count: number,
  rows: number,
  innerW: number,
  isWinners: boolean,
  isGrandDone: boolean,
  hideId: boolean,
  mode: StageWallMode = 'stage',
  hasGift = false,
) {
  const hero = (isWinners || mode === 'showcase') && count <= 3
  const compact = !hero && hideId
  const cardPadX = hero
    ? clamp(Math.round(d * 0.14), 18, 36)
    : hasGift
      ? clamp(Math.round(d * 0.4), 20, 60)
      : clamp(Math.round(d * 0.18), 10, 28)
  const cardWidth = d + cardPadX

  let gapX: number
  if (hero && count === 2 && rows === 1) {
    gapX = clamp(Math.round(innerW * 0.08), 32, 130)
  } else if (hero && count === 3 && rows === 1) {
    gapX = clamp(Math.round(innerW * 0.055), 24, 92)
  } else {
    gapX = clamp(Math.round(d * 0.16), 8, 28)
  }

  let gapY = clamp(Math.round(d * 0.15), 8, 26)
  if (isGrandDone && rows > 1) gapY = Math.max(gapY, 26)

  const deptMarginTop = hero
    ? clamp(Math.round(d * 0.065), 14, 22)
    : compact
      ? clamp(Math.round(d * 0.065), 5, 10)
      : clamp(Math.round(d * 0.075), 6, 12)

  const deptFontSize = hero
    ? clamp(Math.round(d * 0.095), 18, 32)
    : compact
      ? clamp(Math.round(d * 0.165), 13, 22)
      : clamp(Math.round(d * 0.15), 12, 24)

  const idFontSize = hideId ? 0 : clamp(Math.round(d * 0.115), 11, 17)

  const deptHeight = Math.ceil(deptFontSize * 1.35)
  const idHeight = hideId ? 0 : 2 + Math.ceil(idFontSize * 1.35)
  const giftFontSize = hasGift ? Math.max(13, deptFontSize) : 0
  const giftHeight = hasGift ? 4 + Math.ceil(giftFontSize * 1.3 * 2) : 0
  const cardHeight = d + deptMarginTop + deptHeight + idHeight + giftHeight

  return { cardWidth, cardHeight, gapX, gapY, deptMarginTop, deptFontSize, idFontSize, giftFontSize }
}

/** 列舉所有不同的均衡列數候選（cols = ceil(count / rows)） */
function candidateGrids(count: number): Array<{ rows: number; cols: number }> {
  const seenCols = new Set<number>()
  const list: Array<{ rows: number; cols: number }> = []
  for (let rows = 1; rows <= count; rows++) {
    const cols = Math.ceil(count / rows)
    if (seenCols.has(cols)) continue
    seenCols.add(cols)
    list.push({ rows, cols })
    if (cols === 1) break
  }
  return list
}

function solveSinglePage(
  pageItems: number,
  innerW: number,
  innerH: number,
  sidePad: number,
  minAvatar: number,
  isWinners: boolean,
  isGrandDone: boolean,
  mode: StageWallMode,
  hideId: boolean,
  hasGift: boolean,
): (Omit<StageWallLayout, 'perPage' | 'pageCount'> & { fits: boolean }) | null {
  const cap = maxAvatarCap(pageItems, isWinners, mode)
  if (cap < minAvatar) return null

  const grids = candidateGrids(pageItems)
  let best: (Omit<StageWallLayout, 'perPage' | 'pageCount'> & { fits: boolean }) | null = null

  for (const { rows, cols } of grids) {
    let lo = minAvatar
    let hi = cap
    let fitD = 0

    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const m = measureCardMetrics(mid, pageItems, rows, innerW, isWinners, isGrandDone, hideId, mode, hasGift)
      const totalW = cols * m.cardWidth + (cols - 1) * m.gapX
      const totalH = rows * m.cardHeight + (rows - 1) * m.gapY
      if (totalW <= innerW && totalH <= innerH) {
        fitD = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }

    if (fitD > 0) {
      const m = measureCardMetrics(fitD, pageItems, rows, innerW, isWinners, isGrandDone, hideId, mode, hasGift)
      const exactWallW = cols * m.cardWidth + (cols - 1) * m.gapX + sidePad * 2 + 4
      const candidate = {
        cols,
        rows,
        avatarSize: fitD,
        cardWidth: m.cardWidth,
        gapX: m.gapX,
        gapY: m.gapY,
        deptFontSize: m.deptFontSize,
        idFontSize: m.idFontSize,
        giftFontSize: m.giftFontSize,
        deptMarginTop: m.deptMarginTop,
        wallMaxWidth: Math.min(innerW + sidePad * 2, exactWallW),
        hideId,
        scrollable: false,
        fits: true,
      }
      // 僅當明顯更大（> +2px）時才增加行數，避免寬螢幕把 5 人拆成 3+2
      if (!best || candidate.avatarSize > best.avatarSize + 2) {
        best = candidate
      }
    }
  }

  return best
}

function fitPageBest(
  pageItems: number,
  innerW: number,
  innerH: number,
  sidePad: number,
  minAvatar: number,
  isWinners: boolean,
  isGrandDone: boolean,
  mode: StageWallMode,
  hasGift: boolean,
  showId: boolean,
): (Omit<StageWallLayout, 'perPage' | 'pageCount'> & { fits: boolean }) | null {
  const hero = (isWinners || mode === 'showcase') && pageItems <= 3
  if (hero) {
    return solveSinglePage(pageItems, innerW, innerH, sidePad, minAvatar, true, isGrandDone, mode, true, hasGift)
  }
  if (!showId) {
    return solveSinglePage(pageItems, innerW, innerH, sidePad, minAvatar, isWinners, isGrandDone, mode, true, hasGift)
  }

  // 先嚐試展示「姓名 + 部門 + 工號」；若放不下或頭像明顯偏小，則切到緊湊態隱藏工號換取更大頭像
  const normal = solveSinglePage(pageItems, innerW, innerH, sidePad, minAvatar, isWinners, isGrandDone, mode, false, hasGift)
  if (normal && normal.avatarSize >= Math.max(COMPACT_TRIGGER_AVATAR, minAvatar + 12) && pageItems <= 36) {
    return normal
  }

  const compact = solveSinglePage(pageItems, innerW, innerH, sidePad, minAvatar, isWinners, isGrandDone, mode, true, hasGift)
  if (compact && (!normal || compact.avatarSize >= normal.avatarSize + 6)) {
    return compact
  }
  return normal ?? compact
}

export type ShowcaseCapacityInput = Pick<StageWallLayoutInput, 'count' | 'width' | 'height' | 'isGrandDone' | 'hasGift' | 'showId'> & {
  /** 指定頭像的可讀下限；不給就照畫面大小決定 */
  minAvatar?: number
}

/**
 * 全螢幕中獎名單一頁最多放得下幾個人（每張卡仍維持投影級的可讀大小）。
 *
 * 得主比這個數字多就要分頁。分頁時照部門排、同部門盡量放同一頁（見 winnerPages.ts），
 * 每一頁的人數不一樣，所以這裡給的是「上限」，每一頁再各自用 computeStageWallLayout 算版面。
 * 畫面小到連一個人都放不下可讀大小時回傳 count（不分頁，交給既有的縮小備援）。
 */
export function showcaseCapacity(input: ShowcaseCapacityInput): number {
  const { count, width, height, isGrandDone = false, hasGift = false, showId = true } = input
  if (count <= 0 || width <= 0 || height <= 0) return Math.max(1, count)
  const sidePad = 10
  const innerW = Math.max(80, width - sidePad * 2)
  const innerH = Math.max(80, height - (isGrandDone ? 30 : 10) - 10)
  const minAvatar = input.minAvatar ?? showcaseMinAvatarFor(width, height)
  let capacity = 0
  for (let n = 1; n <= count; n++) {
    if (fitPageBest(n, innerW, innerH, sidePad, minAvatar, true, isGrandDone, 'showcase', hasGift, showId)) capacity = n
    // 1~3 人用放大的英雄版面，窄畫面上可能反而比 4 人難放；過了 3 人之後放不下就是到頂了
    else if (n > 3) break
  }
  return capacity || count
}

export type ShowcasePagingInput = ShowcaseCapacityInput & {
  /** 分頁列佔掉的高度 */
  pagerHeight: number
}

/**
 * 全螢幕名單要不要分頁、分頁時一頁最多幾個人。height 是「不含分頁列」時名單可用的高度。
 *
 * 要不要分頁只看不含分頁列的高度：分頁列一出現名單就變矮，如果拿變矮後的高度再判斷一次，
 * 可讀下限可能跟著放寬（見 showcaseMinAvatarFor）、變成一頁放得下，分頁列就會反覆出現又消失。
 * 分頁時的容量用扣掉分頁列的高度算，可讀下限維持原本畫面的標準，而且一定比總人數少。
 */
export function showcasePaging(input: ShowcasePagingInput): { paged: boolean; capacity: number } {
  const { pagerHeight, ...rest } = input
  const full = showcaseCapacity(rest)
  if (rest.count <= full) return { paged: false, capacity: full }
  const minAvatar = rest.minAvatar ?? showcaseMinAvatarFor(rest.width, rest.height)
  const shorter = showcaseCapacity({ ...rest, height: Math.max(1, rest.height - Math.max(0, pagerHeight)), minAvatar })
  return { paged: true, capacity: Math.max(1, Math.min(full, shorter)) }
}

export type StageWallCapacityInput = Pick<StageWallLayoutInput, 'count' | 'width' | 'height' | 'isWinners' | 'isGrandDone' | 'hasGift' | 'showId'>

/**
 * 舞台中央的名字牆不用捲動最多排得下幾張卡（不超過 count）。
 * 一輪抽很多人時名字牆只排出這麼多張做效果，完整名單看全螢幕名單；
 * 畫面還沒量到、或連最小的版面都要捲動時回傳 count。
 */
export function stageWallCapacity(input: StageWallCapacityInput): number {
  const { count, width, height } = input
  if (count <= 0) return 0
  if (width <= 0 || height <= 0) return count
  for (let n = count; n >= 1; n--) {
    const layout = computeStageWallLayout({ ...input, count: n, mode: 'stage' })
    if (layout && !layout.scrollable) return n
  }
  return count
}

/**
 * 計算大螢幕席位牆最優分行/分頁與卡片尺寸。
 * 當容器尚未完成測量（width/height <= 0）時返回 null，由 CSS 備援樣式渲染。
 */
export function computeStageWallLayout(input: StageWallLayoutInput): StageWallLayout | null {
  const { count, width, height, isWinners, isGrandDone = false, mode = 'stage', hasGift = false, showId = true } = input
  if (count <= 0 || width <= 0 || height <= 0) return null

  const sidePad = 10
  const topPad = isGrandDone ? 30 : 10
  const bottomPad = 10
  const innerW = Math.max(80, width - sidePad * 2)
  const innerH = Math.max(80, height - topPad - bottomPad)

  // 1. 全螢幕名單模式（showcase）：以投影級可讀下限為底線，單頁放得下則鋪滿放大，放不下則自動均衡分頁
  if (mode === 'showcase') {
    const minAvatar = showcaseMinAvatarFor(width, height)
    const single = fitPageBest(count, innerW, innerH, sidePad, minAvatar, isWinners, isGrandDone, 'showcase', hasGift, showId)
    if (single) {
      const { fits: _fits, ...rest } = single
      return { ...rest, perPage: count, pageCount: 1 }
    }

    // 尋找最少頁數 pageCount，使每頁 perPage = ceil(count / pageCount) 均達到 >= minAvatar 的清晰大尺寸
    for (let pageCount = 2; pageCount <= count; pageCount++) {
      const perPage = Math.ceil(count / pageCount)
      const paged = fitPageBest(perPage, innerW, innerH, sidePad, minAvatar, isWinners, isGrandDone, 'showcase', hasGift, showId)
      if (paged) {
        const { fits: _fits, ...rest } = paged
        return { ...rest, perPage, pageCount }
      }
    }

    // 極端極窄/極矮視口備援（單卡都小於 minAvatar 時，降級到 48px 放 1 張/多張可滾）
    const tiny = fitPageBest(count, innerW, innerH, sidePad, 48, isWinners, isGrandDone, 'showcase', hasGift, showId)
    if (tiny) {
      const { fits: _fits, ...rest } = tiny
      return { ...rest, perPage: count, pageCount: 1 }
    }
  }

  // 2. 常規舞台模式（stage）：優先一個畫面放下，極端人數達到最小可讀字號後允許縱向頂部對齊滾動
  const singleStage = fitPageBest(count, innerW, innerH, sidePad, STAGE_MIN_AVATAR, isWinners, isGrandDone, mode, hasGift, showId)
  if (singleStage) {
    const { fits: _fits, ...rest } = singleStage
    return { ...rest, perPage: count, pageCount: 1 }
  }

  const fallbackD = STAGE_MIN_AVATAR
  const m = measureCardMetrics(fallbackD, count, 2, innerW, isWinners, isGrandDone, true, mode, hasGift)
  const maxColsByWidth = Math.max(1, Math.floor((innerW + m.gapX) / (m.cardWidth + m.gapX)))
  const cols = Math.min(count, maxColsByWidth)
  const rows = Math.ceil(count / cols)
  const exactWallW = cols * m.cardWidth + (cols - 1) * m.gapX + sidePad * 2 + 4

  return {
    cols,
    rows,
    perPage: count,
    pageCount: 1,
    avatarSize: fallbackD,
    cardWidth: m.cardWidth,
    gapX: m.gapX,
    gapY: m.gapY,
    deptFontSize: m.deptFontSize,
    idFontSize: m.idFontSize,
    giftFontSize: m.giftFontSize,
    deptMarginTop: m.deptMarginTop,
    wallMaxWidth: Math.min(innerW + sidePad * 2, exactWallW),
    hideId: true,
    scrollable: true,
  }
}
