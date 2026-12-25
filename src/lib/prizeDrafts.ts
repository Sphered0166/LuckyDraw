/**
 * 獎項設定頁的草稿。
 * 改到一半沒按「儲存獎項」就切到別頁時，修改不能無聲無息地消失：
 * 內容沒問題就自動儲存；有問題（例如名稱空白）就暫時留著，回到這一頁可以繼續改。
 *
 * 草稿只代表「自己改過的欄位」。其他欄位一律跟著最新儲存的內容，
 * 這樣別的視窗剛存的修改、匯入的備份，都不會被這一頁的舊畫面蓋回去。
 */

import type { Prize, PrizeEffectConfig } from '../store/types'

/** usage：這個獎項已經抽出幾份，只給畫面用，不存檔 */
export type PrizeDraft = Prize & { usage: number }

/** 每一列草稿是從哪一版已儲存的內容改起的 */
export type DraftBase = ReadonlyMap<string, Prize>

export const baseOf = (prizes: readonly Prize[]): Map<string, Prize> => new Map(prizes.map((p) => [p.id, p]))

/** 草稿 → 可儲存的獎項：去掉統計欄位與首尾空白 */
export function toPrize({ usage: _usage, ...p }: PrizeDraft): Prize {
  return {
    ...p,
    name: p.name.trim(),
    gift: p.gift.trim(),
    ...(p.giftItems ? { giftItems: p.giftItems.map((item) => ({ ...item, name: item.name.trim() })) } : {}),
  }
}

/** 用來比對內容有沒有變 */
export const prizeKey = (prize: Prize) => JSON.stringify(toPrize({ ...prize, usage: 0 }))

/** 哪些獎項的草稿和已儲存的內容不同；別台已經刪掉的獎項不算 */
export function dirtyIds(drafts: readonly PrizeDraft[], prizes: readonly Prize[]): string[] {
  const saved = new Map(prizes.map((p) => [p.id, prizeKey(p)]))
  return drafts.filter((d) => saved.has(d.id) && prizeKey(d) !== saved.get(d.id)).map((d) => d.id)
}

/** 這一列草稿裡改過的欄位（和改之前的那一版比） */
function editedFields(draft: PrizeDraft, from: Prize): Partial<Prize> {
  const now = draft as unknown as Record<string, unknown>
  const before = from as unknown as Record<string, unknown>
  const keys = [...new Set([...Object.keys(now), ...Object.keys(before)])].filter((key) => key !== 'id' && key !== 'usage')
  const changed = keys.filter((key) => JSON.stringify(now[key]) !== JSON.stringify(before[key]))
  return Object.fromEntries(changed.map((key) => [key, now[key]])) as Partial<Prize>
}

/**
 * 獎項有更新時重新整理草稿：自己改過的欄位留著，其他欄位用最新儲存的內容。
 * 已經被刪掉的獎項不留，新增的獎項補上。
 * @param base  rows 是從哪一版改起的
 * @param usage 各獎項已經抽出幾份
 */
export function mergeDrafts(
  rows: readonly PrizeDraft[],
  prizes: readonly Prize[],
  base: DraftBase,
  usage: Readonly<Record<string, number>> = {},
): PrizeDraft[] {
  const byId = new Map(rows.map((row) => [row.id, row]))
  return prizes.map((prize) => {
    const row = byId.get(prize.id)
    const from = base.get(prize.id)
    return { ...prize, ...(row && from ? editedFields(row, from) : {}), usage: usage[prize.id] ?? 0 }
  })
}

const effectAssets = (effect: PrizeEffectConfig | undefined) => [effect?.introAssetId, effect?.bgAssetId].filter((id): id is string => !!id)

/** drop：這次之後用不到、可以刪掉的影片檔 */
export type EffectSaveResult = { ok: boolean; reason?: string; drop: string[] }

/**
 * 影片特效是即時儲存的（上傳完影片不必再按「儲存獎項」）。
 * 只把這一個獎項的特效寫進已儲存的內容：其他獎項改到一半、還沒按儲存的內容不能被一起存進去。
 * 換掉或清除的舊影片要等新的設定存好才刪；沒存成功時舊的留著，要清的是剛上傳的那個。
 * @param prizes 現在已儲存的獎項（不是畫面上的草稿）
 * @param effect 新的特效，或「照現在儲存的內容算出新特效」的函式。
 *   上傳影片要一段時間，期間可能改了別的設定：上傳完要照當下儲存的內容補上，不能把開始上傳時的舊設定寫回去
 */
export function saveEffectOnly(
  prizes: readonly Prize[],
  id: string,
  effect: PrizeEffectConfig | ((saved: Prize | undefined) => PrizeEffectConfig),
  savePrizes: (prizes: Prize[]) => { ok: boolean; reason?: string },
): EffectSaveResult {
  const saved = prizes.find((p) => p.id === id)
  const next = typeof effect === 'function' ? effect(saved) : effect
  const before = effectAssets(saved?.effect)
  const after = effectAssets(next)
  const uploaded = after.filter((asset) => !before.includes(asset))
  if (!saved) return { ok: false, reason: '這個獎項已經被刪除，特效沒有儲存', drop: uploaded }
  const res = savePrizes(prizes.map((p) => (p.id === id ? { ...p, effect: next } : p)))
  if (!res.ok) return { ok: false, reason: res.reason ?? '特效配置儲存失敗', drop: uploaded }
  return { ok: true, drop: before.filter((asset) => !after.includes(asset)) }
}

/** 離開頁面時沒能儲存的修改，留到下次回來。只留改過的那幾列，連同它們是從哪一版改起的 */
let stash: { rows: PrizeDraft[]; base: Map<string, Prize> } | null = null

export const clearStash = () => {
  stash = null
}

/**
 * 回到頁面時，上次留下的修改裡還能接著改的部分。
 * 獎項在這段時間被別處改過（別的視窗、匯入備份、恢復初始狀態）或刪掉的就放棄：
 * 那些修改是對著舊內容做的，留著只會把新的蓋掉。dropped 是放棄了幾個獎項的修改。
 */
export function stashedDrafts(prizes: readonly Prize[]): { rows: PrizeDraft[]; dropped: number } {
  if (!stash) return { rows: [], dropped: 0 }
  const { rows, base } = stash
  const saved = new Map(prizes.map((p) => [p.id, prizeKey(p)]))
  const usable = rows.filter((row) => {
    const from = base.get(row.id)
    return !!from && saved.get(row.id) === prizeKey(from)
  })
  return { rows: usable, dropped: rows.length - usable.length }
}

export type LeaveResult = { status: 'clean' } | { status: 'saved' } | { status: 'kept'; reason: string }

/**
 * 離開獎項設定頁時呼叫。
 * clean：沒有修改；saved：已自動儲存；kept：內容有問題沒有儲存，修改留著。
 * @param base drafts 是從哪一版改起的；prizes 是現在儲存的內容，可能比 base 新
 */
export function leaveWithDrafts(
  drafts: readonly PrizeDraft[],
  base: DraftBase,
  prizes: readonly Prize[],
  savePrizes: (prizes: Prize[]) => { ok: boolean; reason?: string },
): LeaveResult {
  // 只帶上自己改過的欄位：別台剛存的其他欄位、剛刪掉的獎項，都以現在的內容為準
  const rows = mergeDrafts(drafts, prizes, base)
  const dirty = new Set(dirtyIds(rows, prizes))
  if (!dirty.size) {
    stash = null
    return { status: 'clean' }
  }
  const res = savePrizes(rows.map(toPrize))
  if (res.ok) {
    stash = null
    return { status: 'saved' }
  }
  stash = { rows: rows.filter((row) => dirty.has(row.id)), base: baseOf(prizes.filter((p) => dirty.has(p.id))) }
  return { status: 'kept', reason: res.reason ?? '內容有問題' }
}
