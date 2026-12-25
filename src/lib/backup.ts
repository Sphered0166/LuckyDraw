/**
 * 備份檔的檢查。
 * 匯入備份會取代全部資料，所以先確認選到的檔案真的是備份、內容也完整，
 * 不能把隨便一個 JSON 匯進來之後還顯示「備份已匯入」。
 */

import type { LotteryData } from '../store/types'

export type BackupSummary = { people: number; prizes: number; records: number; voided: number }

export type BackupCheck =
  | { ok: true; data: Partial<LotteryData>; summary: BackupSummary }
  | { ok: false; reason: string }

const NOT_BACKUP = '這不是年會抽獎的備份檔，請選擇用「匯出備份」存下來的檔案'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const isNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value)

/** 編號：通常是文字；手動改過資料檔的可能是數字，一樣能用 */
const isId = (value: unknown) => isText(value) || isNumber(value)
const textOrAbsent = (value: unknown) => value === undefined || typeof value === 'string'
const numberOrAbsent = (value: unknown) => value === undefined || isNumber(value)
const textsOrAbsent = (value: unknown) => value === undefined || (Array.isArray(value) && value.every((item) => typeof item === 'string'))

// 選填的欄位：沒有或是 null 都當成沒填（畫面本來就處理得了），有填就要是對的型別
const unset = (value: unknown) => value === undefined || value === null
const optionalText = (value: unknown) => unset(value) || typeof value === 'string'
const optionalTexts = (value: unknown) => unset(value) || textsOrAbsent(value)
const optionalList = (value: unknown, valid: (item: unknown) => boolean) => unset(value) || (Array.isArray(value) && value.every(valid))

// 會直接顯示在畫面上的欄位（部門、獎品說明、獎項名稱…）必須是文字：
// 匯入一個欄位是物件的檔案，畫面會在每次開啟時出錯，連「匯入備份」的按鈕都按不到
const isPerson = (value: unknown) =>
  isObject(value) && isId(value.id) && isText(value.name) && textOrAbsent(value.dept) && textsOrAbsent(value.zones)
const isGiftItem = (value: unknown) => isObject(value) && typeof value.name === 'string'
const isEffect = (value: unknown) => isObject(value) && optionalText(value.introName) && optionalText(value.bgName)
const isPrize = (value: unknown) =>
  isObject(value) && isId(value.id) && isText(value.name) && typeof value.gift === 'string' && isNumber(value.total) && numberOrAbsent(value.maxDraw) &&
  optionalTexts(value.zones) && optionalList(value.giftItems, isGiftItem) && (unset(value.effect) || isEffect(value.effect))
const isWinRecord = (value: unknown) =>
  isObject(value) && isId(value.id) && isId(value.prizeId) && isPerson(value.person) && textOrAbsent(value.prizeName) && textOrAbsent(value.gift) &&
  optionalText(value.relayId) && optionalText(value.relayTitle)
const isCopy = (value: unknown) => value === undefined || (isObject(value) && Object.values(value).every((text) => typeof text === 'string'))

const isStep = (value: unknown) => isObject(value) && optionalText(value.title)
const isDeck = (value: unknown) => isObject(value) && optionalText(value.name)
/** 各項設定：整塊要是物件，裡面會顯示在畫面上的名稱（檔名、分區、環節標題）要是文字 */
const SETTINGS: [string, string, (value: Record<string, unknown>) => boolean][] = [
  ['audio', '音樂設定', (v) => optionalText(v.bgmName)],
  ['background', '背景設定', (v) => optionalText(v.imageName)],
  ['draw', '抽獎規則', () => true],
  ['roster', '名單設定', (v) => optionalTexts(v.zones)],
  ['flow', '流程', (v) => optionalList(v.steps, isStep) && optionalList(v.decks, isDeck)],
]

const incomplete = (detail: string): BackupCheck => ({ ok: false, reason: `備份檔內容不完整：${detail}，沒有匯入` })

/**
 * 檢查解析後的備份內容。名單與獎項是每一份備份都有的，缺了就不是備份檔；
 * 舊版備份沒有作廢清單，可以省略。
 */
export function checkBackup(input: unknown): BackupCheck {
  if (!isObject(input) || !Array.isArray(input.people) || !Array.isArray(input.prizes)) return { ok: false, reason: NOT_BACKUP }
  const { people, prizes } = input
  const records = input.records ?? []
  const voided = input.voided ?? []
  if (!Array.isArray(records)) return incomplete('中獎記錄的格式不對')
  if (!Array.isArray(voided)) return incomplete('作廢記錄的格式不對')
  if (!prizes.length) return incomplete('裡面沒有任何獎項')
  if (!isCopy(input.copy)) return incomplete('畫面文案的格式不對')
  for (const [key, label, valid] of SETTINGS) {
    const value = input[key]
    if (!unset(value) && !(isObject(value) && valid(value))) return incomplete(`${label}的格式不對`)
  }

  const parts: [string, readonly unknown[], (value: unknown) => boolean][] = [
    ['名單', people, isPerson],
    ['獎項', prizes, isPrize],
    ['中獎記錄', records, isWinRecord],
    ['作廢記錄', voided, isWinRecord],
  ]
  for (const [label, list, valid] of parts) {
    const at = list.findIndex((item) => !valid(item))
    if (at >= 0) return incomplete(`${label}第 ${at + 1} 筆的格式不對`)
  }
  return {
    ok: true,
    data: input as Partial<LotteryData>,
    summary: { people: people.length, prizes: prizes.length, records: records.length, voided: voided.length },
  }
}

/** 欄位名稱以 assetId / assetIds 結尾的，值就是上傳檔案的編號 */
const ASSET_KEY = /assetIds?$/i
/** 與伺服器存檔時的檔名規則一致（server/store.js 的 safeAssetId） */
const ASSET_ID = /^[A-Za-z0-9._-]+$/
/** 最多檢查這麼多個檔案：正常的活動遠少於此，超過的多半是壞掉或刻意做的檔案 */
export const MAX_BACKUP_ASSETS = 2000

/**
 * 備份裡用到哪些上傳的檔案（背景圖、音樂、獎項影片、簡報與投影片）。
 * 備份檔不含這些檔案本身，換電腦匯入後要靠這份清單檢查缺了哪些。
 * 內容來自使用者選的檔案：只收格式正確的編號、數量有上限，也不用遞迴（巢狀太深的檔案會把堆疊用完）。
 */
export function backupAssetIds(data: unknown): string[] {
  const found = new Set<string>()
  const todo: [unknown, string][] = [[data, '']]
  while (todo.length && found.size < MAX_BACKUP_ASSETS) {
    const [value, key] = todo.pop()!
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i -= 1) todo.push([value[i], key])
    } else if (isObject(value)) {
      const entries = Object.entries(value)
      for (let i = entries.length - 1; i >= 0; i -= 1) todo.push([entries[i][1], entries[i][0]])
    } else if (ASSET_KEY.test(key) && typeof value === 'string' && ASSET_ID.test(value)) {
      found.add(value)
    }
  }
  return [...found]
}
