/**
 * 多種獎品：一個獎項底下可以預先列出多項獨立設定的獎品，一輪同時抽出。
 * 每位得主對應一份，對應關係寫進中獎記錄（gift / giftId）。
 */

import type { GiftItem, Person, Prize, Winner, WinRecord } from '../store/types'
import { uid } from './random.ts'

export function isMultiGift(prize: Pick<Prize, 'giftItems'>): boolean {
  return !!prize.giftItems?.length
}

export function giftTotal(items: readonly GiftItem[]): number {
  return items.reduce((sum, item) => sum + item.qty, 0)
}

/** 讀取外部資料時過濾壞資料；沒有任何有效項目時視為一般獎項 */
export function normalizeGiftItems(raw: unknown): GiftItem[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  const items: GiftItem[] = []
  for (const item of raw) {
    if (!item || typeof item.name !== 'string' || !item.name.trim()) continue
    const id = typeof item.id === 'string' && item.id && !seen.has(item.id) ? item.id : uid()
    seen.add(id)
    items.push({ id, name: item.name, qty: Math.max(1, Math.floor(Number(item.qty)) || 1) })
  }
  return items.length ? items : undefined
}

/** 某獎項底下，各項獎品已經抽出幾份 */
export function usedGiftCounts(records: readonly WinRecord[], prizeId: string): Record<string, number> {
  const map: Record<string, number> = {}
  for (const r of records) {
    if (r.prizeId === prizeId && r.giftId) map[r.giftId] = (map[r.giftId] ?? 0) + 1
  }
  return map
}

export type GiftProgress = { id: string; name: string; qty: number; used: number; left: number }

/** 多種獎品的獎項：每一種抽了幾份、還剩幾份，照清單順序 */
export function giftProgress(prize: Pick<Prize, 'id' | 'giftItems'>, records: readonly WinRecord[]): GiftProgress[] {
  const used = usedGiftCounts(records, prize.id)
  return (prize.giftItems ?? []).map(({ id, name, qty }) => {
    const n = used[id] ?? 0
    return { id, name, qty, used: n, left: Math.max(0, qty - n) }
  })
}

/**
 * 接下來 n 位得主依序對應到的獎品：照清單由上而下，跳過已抽完的項目。
 * 公平性來自得主順序（抽樣函式回傳前已洗牌），獎品照順序發就等於隨機配對，
 * 大螢幕也因此能按清單順序顯示。
 */
export function nextGifts(
  prize: Prize,
  records: readonly WinRecord[],
  n: number,
): { gift: string; giftId?: string }[] {
  const used = usedGiftCounts(records, prize.id)
  const out: { gift: string; giftId?: string }[] = []
  for (const item of prize.giftItems ?? []) {
    for (let left = item.qty - (used[item.id] ?? 0); left > 0 && out.length < n; left--) {
      out.push({ gift: item.name, giftId: item.id })
    }
  }
  while (out.length < n) out.push({ gift: prize.gift })
  return out
}

/** 儲存前檢查；回傳錯誤訊息，沒問題則回傳空字串 */
export function checkGiftItems(prize: Prize, previous: Prize | undefined, records: readonly WinRecord[]): string {
  const items = prize.giftItems ?? []
  const used = usedGiftCounts(records, prize.id)
  const hasRecords = records.some((r) => r.prizeId === prize.id)
  if (hasRecords && previous && isMultiGift(previous) !== isMultiGift(prize)) {
    return `「${prize.name}」已有中獎記錄，不能切換多種獎品模式`
  }
  for (const [i, item] of items.entries()) {
    if (!item.name.trim()) return `「${prize.name}」第 ${i + 1} 項獎品還沒填名稱`
    if (!Number.isInteger(item.qty) || item.qty < 1) return `「${prize.name}」的「${item.name}」數量必須是大於 0 的整數`
    if (item.qty < (used[item.id] ?? 0)) return `「${item.name}」已抽出 ${used[item.id]} 份，數量不能更少`
  }
  const ids = new Set(items.map((item) => item.id))
  const missing = records.find((r) => r.prizeId === prize.id && r.giftId && !ids.has(r.giftId))
  return missing && isMultiGift(prize) ? `「${missing.gift}」已經抽出，不能從清單移除` : ''
}

/**
 * 批次貼上：一行一項。行尾可帶數量，支援「保溫杯 x3」「保溫杯×3」「保溫杯*3」，
 * 以及從 Excel 複製兩欄（以 Tab 分隔）。
 */
export function parseGiftLines(text: string): GiftItem[] {
  const items: GiftItem[] = []
  for (const line of text.split(/\r?\n/)) {
    const raw = line.trim()
    if (!raw) continue
    const m = raw.match(/^(.+?)(?:\s*[×*＊]\s*|\s+[xX]|\t\s*)(\d{1,4})$/)
    const qty = m ? Number(m[2]) : 0
    items.push({ id: uid(), name: (qty > 0 ? m![1] : raw).trim().slice(0, 40), qty: Math.max(1, qty) })
  }
  return items
}

/** 獎品說明；多種獎品時補上款數 */
export function giftLabel(prize: Prize): string {
  return isMultiGift(prize) ? `${prize.gift}（${prize.giftItems!.length} 款）` : prize.gift
}

/** 中獎記錄轉成展示用的得主；只有多種獎品才需要在名字旁標出獎品 */
export function winnerOf(record: Pick<WinRecord, 'person' | 'gift' | 'giftId'>): Winner {
  return record.giftId ? { ...record.person, gift: record.gift } : record.person
}

/** showDept 傳 false：這次名單沒有部門欄，不顯示部門 */
export function winnerText(w: Person & { gift?: string }, showDept = true): string {
  return `${w.name}${showDept && w.dept ? ` · ${w.dept}` : ''}${w.gift ? ` → ${w.gift}` : ''}`
}
