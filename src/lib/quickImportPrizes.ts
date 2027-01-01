/**
 * 快速匯入的「獎項」工作表：一列一份獎品，同一個獎項寫成好幾列就是「多種獎品」。
 *
 * 除了有什麼獎，也寫怎麼抽：
 * - 「每輪抽幾位」留白是一次抽完，填數字就分成幾輪
 * - 「抽獎方式」留白是一般抽獎；填「接力」是接力抽獎（得主上台抽下一位），同一個「接力場次」的獎項放在同一場一起抽
 */

import type { GiftItem, Prize, RelayOrder } from '../store/types'
import { NO_ZONE, nameKey, parseZones } from './zones.ts'
import { BATCH_LIMIT } from './drawLimits.ts'
import { isMultiGift } from './gifts.ts'
import { slotsOf } from './slotCheck.ts'
import { findHeader, hasContent, headerKey, isUnzonedWord, wholeNumber, type SheetRows, type Spelling } from './quickImportShared.ts'

/** 流程裡的一個抽獎環節，照現場抽的順序（小獎先抽） */
export type DrawPlan =
  | { kind: 'lottery'; prizeId: string; batch?: number; /** 多種獎品一輪只抽一種 */ eachGift?: true }
  | { kind: 'relay'; title: string; order: RelayOrder; zone: string | null; prizeIds: string[] }

export type PrizePart = {
  prizes: Prize[]
  draws: DrawPlan[]
  /** 一般抽獎裡一輪最多要抽幾位；「每輪人數上限」比這個小的話要調高，不然抽不完 */
  batchMax: number
  warnings: string[]
}

export const PRIZE_LIMITS = { prizes: 100, giftsPerPrize: 50, prizeTotal: 10000 }

const PRIZE_NAME_LENGTH = 20
const GIFT_NAME_LENGTH = 40
const SESSION_NAME_LENGTH = 30

type PrizeColumn = 'name' | 'gift' | 'total' | 'maxDraw' | 'zones' | 'perRound' | 'method' | 'session'

const PRIZE_HEADERS: Record<string, PrizeColumn> = {
  獎項名稱: 'name', 獎項: 'name', 獎別: 'name', 獎項名: 'name', 名稱: 'name', prize: 'name',
  獎品: 'gift', 獎品名稱: 'gift', 獎品內容: 'gift', 禮品: 'gift', 品項: 'gift', gift: 'gift',
  數量: 'total', 獎品數量: 'total', 名額: 'total', 份數: 'total', 人數: 'total', total: 'total', qty: 'total',
  最大抽出量: 'maxDraw', 本次抽出: 'maxDraw', 今晚抽出: 'maxDraw', 抽出量: 'maxDraw', 抽出數量: 'maxDraw', maxdraw: 'maxDraw',
  開放分區: 'zones', 分區: 'zones', 限定分區: 'zones', 參加分區: 'zones', 可抽分區: 'zones', zones: 'zones',
  每輪抽幾位: 'perRound', 每輪人數: 'perRound', 每輪抽出: 'perRound', 每輪抽取: 'perRound', 每輪: 'perRound', 每次抽幾位: 'perRound', 一輪抽幾位: 'perRound', batch: 'perRound',
  抽獎方式: 'method', 抽法: 'method', 抽獎方法: 'method', 方式: 'method', method: 'method',
  接力場次: 'session', 場次: 'session', 接力名稱: 'session', 接力場次名稱: 'session', session: 'session',
}

type PrizeColumns = Record<PrizeColumn, number>

function prizeColumns(row: readonly string[]): PrizeColumns | null {
  const found: PrizeColumns = { name: -1, gift: -1, total: -1, maxDraw: -1, zones: -1, perRound: -1, method: -1, session: -1 }
  row.forEach((cell, index) => {
    const key = headerKey(cell ?? '')
    if (!Object.hasOwn(PRIZE_HEADERS, key)) return
    const column = PRIZE_HEADERS[key]
    if (found[column] < 0) found[column] = index
  })
  return found.name >= 0 && found.total >= 0 ? found : null
}

/** 抽法：一般抽獎，或接力抽獎（order 為 null 代表只寫了「接力」，沒有指定出場順序） */
type Method = { relay: false; each?: boolean } | { relay: true; order: RelayOrder | null }

const NORMAL_WORDS = new Set(['一般', '一般抽獎', '批次', '批次抽獎', '一次抽完', '普通', 'normal', '隨機', '隨機抽獎', '電腦隨機', '電腦抽獎', '電腦隨機抽獎'])
/** 流程編排畫面上的出場順序寫法：照抄過來不用再加「接力」兩個字 */
const ORDER_ALIASES = new Map<string, RelayOrder>([['接力抽下一位', 'relay'], ['照名單順序', 'list'], ['第一抽隨機排序', 'shuffle']])
export const METHOD_HINT = '一般、每種獎品分開抽、接力、接力（照名單順序）、接力（隨機排序）'

/** 看不懂的寫法回傳 null */
function parseMethod(text: string): Method | null {
  const key = text.normalize('NFKC').toLowerCase().replace(/[\s()（）:：·,，、]/g, '')
  const isRelay = /接力|relay/.test(key)
  if (NORMAL_WORDS.has(key) || (!isRelay && key.startsWith('一般'))) return { relay: false }
  // 「每種獎品分開抽」「分開抽」：多種獎品的獎項一輪只抽一種
  if (!isRelay && /分開抽|逐項抽/.test(key)) return { relay: false, each: true }
  const alias = ORDER_ALIASES.get(key)
  if (alias) return { relay: true, order: alias }
  // 沒寫「接力」就不猜：「隨機」多半是指一般的電腦隨機抽獎，當成接力會變成得主一位一位上台
  if (!isRelay) return null
  if (/隨機|洗牌|shuffle/.test(key)) return { relay: true, order: 'shuffle' }
  if (/名單|list/.test(key)) return { relay: true, order: 'list' }
  if (/下一位/.test(key)) return { relay: true, order: 'relay' }
  if (/^(接力|接力抽獎|relay)$/.test(key)) return { relay: true, order: null }
  return null
}

/** 只寫「接力」（沒指定出場順序）和任何一種接力都不衝突 */
function sameMethod(a: Method, b: Method): boolean {
  if (!a.relay || !b.relay) return !a.relay && !b.relay && !!a.each === !!b.each
  return a.order === null || b.order === null || a.order === b.order
}
const isVague = (method: Method) => method.relay && method.order === null

type PrizeDraft = {
  name: string
  maxDraw: number | null
  /** 哪一列填了最大抽出量；多種獎品不能填 */
  capRow: number | null
  zones: string[]
  gifts: { name: string; qty: number }[]
  perRound: number | null
  method: Method | null
  methodRow: number
  session: string | null
}

/** 整個獎項的設定（怎麼抽）：寫在哪一列都可以，但前後不能不一樣 */
type Settings = Pick<PrizeDraft, 'perRound' | 'method' | 'session'>

function prizeZones(text: string, spelling: Spelling): string[] {
  return [...new Set(parseZones(text).map((zone) => (isUnzonedWord(zone) ? NO_ZONE : spelling.of(zone))))]
}

const zoneNames = (zones: readonly string[]) => zones.map((zone) => zone || '未分區').join('、')

/** 同一個獎項的另一列又寫了一次「怎麼抽」：沒寫過的補上，和先前不一樣就是錯誤 */
function mergeSettings(draft: PrizeDraft, row: Settings, rowNumber: number, at: string): string | null {
  const clash =
    (row.perRound !== null && draft.perRound !== null && row.perRound !== draft.perRound) ||
    (row.method && draft.method && !sameMethod(row.method, draft.method)) ||
    (row.session !== null && draft.session !== null && nameKey(row.session) !== nameKey(draft.session))
  if (clash) return `${at}：「${draft.name}」的每輪抽幾位、抽獎方式、接力場次是整個獎項的設定，這一列和前面寫的不一樣；請只寫在第一列`
  if (row.perRound !== null) draft.perRound = row.perRound
  if (row.method && (!draft.method || (isVague(draft.method) && !isVague(row.method)))) {
    draft.method = row.method
    draft.methodRow = rowNumber
  }
  if (row.session !== null) draft.session = row.session
  return null
}

type GiftRow = { gift: { name: string; qty: number }; zones: string[]; capText: string; settings: Settings }

/** 同一個獎項的下一列：多一種獎品。回傳錯誤訊息，或要提醒的事（沒有就是空字串） */
function addGiftRow(draft: PrizeDraft, row: GiftRow, at: string, rowNumber: number, where: string): { error?: string; note?: string } {
  const noCap = `「${draft.name}」有多種獎品，會全部抽出，不能另外設定最大抽出量；請把這一格留白`
  if (row.capText) return { error: `${at}：${noCap}` }
  if (draft.capRow !== null) return { error: `${where}第 ${draft.capRow} 列：${noCap}` }
  if (draft.gifts.length >= PRIZE_LIMITS.giftsPerPrize) {
    return { error: `${at}：「${draft.name}」的獎品太多，一個獎項最多 ${PRIZE_LIMITS.giftsPerPrize} 種` }
  }
  const error = mergeSettings(draft, row.settings, rowNumber, at)
  if (error) return { error }
  const added = row.zones.filter((zone) => !draft.zones.includes(zone))
  const wasOpen = draft.zones.length === 0
  draft.gifts.push(row.gift)
  draft.zones.push(...added)
  // 開放分區是整個獎項的設定：第一列留白、後面才寫，容易以為只限定那一種獎品
  return wasOpen && added.length ? { note: `「${draft.name}」的開放分區寫在第 ${rowNumber} 列：整個獎項（所有獎品）都只開放給「${zoneNames(draft.zones)}」` } : {}
}

type Cell = (column: PrizeColumn) => string

/** 這一列的「怎麼抽」；填錯時回傳錯誤訊息 */
function readSettings(cell: Cell, at: string): Settings | string {
  const perRoundText = cell('perRound')
  const perRound = perRoundText ? wholeNumber(perRoundText) : null
  if (perRoundText && (perRound === null || perRound < 1)) {
    return `${at}的「每輪抽幾位」要填 1 以上的整數，或留白代表一次抽完（目前是「${perRoundText}」）`
  }
  const methodText = cell('method')
  const method = methodText ? parseMethod(methodText) : null
  if (methodText && !method) return `${at}的「抽獎方式」看不懂（目前是「${methodText}」）。可以填：${METHOD_HINT}，或留白代表一般抽獎`
  return { perRound, method, session: cell('session').slice(0, SESSION_NAME_LENGTH) || null }
}

type PrizeRows = { drafts: PrizeDraft[]; warnings: string[] }

type RowValues = GiftRow & { cap: number | null }

/** 一列裡獎項名稱以外的內容；填錯時回傳錯誤訊息 */
function readRowValues(cell: Cell, at: string, spelling: Spelling): RowValues | string {
  const qty = wholeNumber(cell('total'))
  if (qty === null || qty < 1 || qty > PRIZE_LIMITS.prizeTotal) {
    return `${at}的數量要填 1 到 ${PRIZE_LIMITS.prizeTotal} 的整數（目前是「${cell('total')}」）`
  }
  const capText = cell('maxDraw')
  const cap = capText ? wholeNumber(capText) : null
  if (capText && (cap === null || cap < 1 || cap > qty)) {
    return `${at}的最大抽出量要填 1 到數量（${qty}）之間的整數，或留白代表全部抽出（目前是「${capText}」）`
  }
  const settings = readSettings(cell, at)
  if (typeof settings === 'string') return settings
  return { gift: { name: cell('gift').slice(0, GIFT_NAME_LENGTH), qty }, zones: prizeZones(cell('zones'), spelling), capText, cap, settings }
}

function readPrizeRows(sheet: SheetRows, spelling: Spelling): PrizeRows | string {
  const where = `「${sheet.name}」工作表`
  if (!hasContent(sheet)) return `${where}沒有任何獎項`
  const header = findHeader(sheet, prizeColumns)
  if (!header) return `${where}的第一列要有「獎項名稱」與「數量」兩個欄位`
  const { columns } = header

  const drafts: PrizeDraft[] = []
  const warnings: string[] = []
  const byName = new Map<string, PrizeDraft>()
  let last: PrizeDraft | null = null
  for (let index = header.index + 1; index < sheet.rows.length; index++) {
    const row = sheet.rows[index]
    if (!row.some((cell) => cell)) continue
    const rowNumber = index + 1
    const at = `${where}第 ${rowNumber} 列`
    const cell: Cell = (column) => (columns[column] >= 0 ? (row[columns[column]] ?? '').trim() : '')

    const fullName = cell('name')
    const name = fullName.slice(0, PRIZE_NAME_LENGTH)
    if (name !== fullName) warnings.push(`${at}的獎項名稱超過 ${PRIZE_NAME_LENGTH} 個字，只取前面的「${name}」`)
    const draft: PrizeDraft | null = name ? (byName.get(nameKey(name)) ?? null) : last
    if (!name && !draft) return `${at}沒有填獎項名稱`

    const values = readRowValues(cell, at, spelling)
    if (typeof values === 'string') return values
    const { gift, zones, capText, cap, settings } = values

    if (draft) {
      const { error, note } = addGiftRow(draft, values, at, rowNumber, where)
      if (error) return error
      if (note) warnings.push(note)
      last = draft
      continue
    }
    if (drafts.length >= PRIZE_LIMITS.prizes) return `${where}的獎項太多，最多 ${PRIZE_LIMITS.prizes} 個`
    const created: PrizeDraft = { name, maxDraw: cap, capRow: capText ? rowNumber : null, zones, gifts: [gift], ...settings, methodRow: rowNumber }
    drafts.push(created)
    byName.set(nameKey(name), created)
    last = created
  }
  return drafts.length ? { drafts, warnings } : `${where}沒有任何獎項`
}

function toPrize(draft: PrizeDraft, newId: () => string): Prize | string {
  const id = newId()
  const zones = draft.zones.length ? { zones: draft.zones } : {}
  if (draft.gifts.length === 1) {
    const [{ name, qty }] = draft.gifts
    return { id, name: draft.name, gift: name || draft.name, total: qty, maxDraw: draft.maxDraw ?? qty, ...zones }
  }
  // 多種獎品：每一種都要有名稱，數量加總就是這個獎項的名額，一律全部抽出
  const giftItems: GiftItem[] = draft.gifts.map((gift, index) => ({ id: newId(), name: gift.name || `${draft.name} ${index + 1}`, qty: gift.qty }))
  const total = giftItems.reduce((sum, item) => sum + item.qty, 0)
  if (total > PRIZE_LIMITS.prizeTotal) return `「${draft.name}」的獎品加起來有 ${total} 份，一個獎項最多 ${PRIZE_LIMITS.prizeTotal} 份`
  return { id, name: draft.name, gift: draft.name, total, maxDraw: total, giftItems, ...zones }
}

type Planned = { draft: PrizeDraft; prize: Prize }

/** 「每種獎品分開抽」的環節；只有一種獎品的獎項用不到，回傳 null 照一般抽獎處理 */
function eachGiftDraw({ draft, prize }: Planned, warnings: string[]): (DrawPlan & { kind: 'lottery' }) | null {
  if (draft.method?.relay !== false || !draft.method.each) return null
  if (!isMultiGift(prize)) {
    warnings.push(`「${prize.name}」只有一種獎品，「每種獎品分開抽」用不到，照一般抽獎處理`)
    return null
  }
  if (draft.perRound !== null) warnings.push(`「${prize.name}」每種獎品分開抽，一輪抽一種，「每輪抽幾位」沒有用到`)
  return { kind: 'lottery', prizeId: prize.id, eachGift: true }
}

/** 一般抽獎的環節：每輪抽幾位不小於名額就是一次抽完；一輪超過上限時照上限分輪 */
function lotteryDraw(item: Planned, warnings: string[]): DrawPlan & { kind: 'lottery' } {
  const each = eachGiftDraw(item, warnings)
  if (each) return each
  const { draft, prize } = item
  const slots = slotsOf(prize)
  const wanted = draft.perRound !== null && draft.perRound < slots ? draft.perRound : slots
  if (wanted > BATCH_LIMIT) {
    warnings.push(`「${prize.name}」一輪要抽 ${wanted} 位，超過每輪最多 ${BATCH_LIMIT} 位的上限，會分成 ${Math.ceil(slots / BATCH_LIMIT)} 輪抽完`)
    return { kind: 'lottery', prizeId: prize.id, batch: BATCH_LIMIT }
  }
  return wanted < slots ? { kind: 'lottery', prizeId: prize.id, batch: wanted } : { kind: 'lottery', prizeId: prize.id }
}

type Session = { title: string; order: RelayOrder | null; orderRow: number; items: Planned[] }

/** 場次的參加分區：場內每個獎項都只開放給同一個分區時就是那個分區，否則不分區（資格照各獎項的開放分區） */
function sessionZone(items: readonly Planned[]): string | null {
  const [first, ...rest] = items.map(({ prize }) => prize.zones ?? [])
  if (first.length !== 1 || first[0] === NO_ZONE) return null
  return rest.every((zones) => zones.length === 1 && zones[0] === first[0]) ? first[0] : null
}

/** 接力獎項併進已經有的場次；出場順序和場次先前寫的不一樣時回傳錯誤訊息 */
function joinSession(session: Session, item: Planned, order: RelayOrder | null, where: string): string | null {
  const { draft } = item
  if (order && session.order && order !== session.order) {
    const name = session.title ? `接力場次「${session.title}」` : '接力抽獎'
    return `${where}第 ${draft.methodRow} 列與第 ${session.orderRow} 列：${name}的出場順序寫得不一樣。同一場只能有一種出場順序；要分成兩場，請在「接力場次」填不同的名稱`
  }
  if (order && !session.order) {
    session.order = order
    session.orderRow = draft.methodRow
  }
  session.items.push(item)
  return null
}

/** 排出現場的抽獎環節：清單由大獎排到小獎，現場由小獎抽到大獎；接力的場次排在場內最小的獎項那個位置 */
function planDraws(planned: readonly Planned[], where: string): { draws: DrawPlan[]; warnings: string[] } | string {
  const warnings: string[] = []
  const sessions = new Map<string, Session>()
  const draws: DrawPlan[] = []
  for (const item of [...planned].reverse()) {
    const { draft, prize } = item
    const method: Method = draft.method ?? (draft.session ? { relay: true, order: null } : { relay: false })
    if (!method.relay) {
      if (draft.session) warnings.push(`「${prize.name}」不是接力抽獎，「接力場次」沒有用到`)
      draws.push(lotteryDraw(item, warnings))
      continue
    }
    if (draft.perRound !== null) warnings.push(`「${prize.name}」用接力抽獎，一次上台一位，「每輪抽幾位」沒有用到`)
    const key = nameKey(draft.session ?? '')
    const session = sessions.get(key)
    if (!session) {
      const created: Session = { title: draft.session ?? '', order: method.order, orderRow: draft.methodRow, items: [item] }
      sessions.set(key, created)
      draws.push({ kind: 'relay', title: created.title, order: 'relay', zone: null, prizeIds: [] })
      continue
    }
    const clash = joinSession(session, item, method.order, where)
    if (clash) return clash
  }
  // 場次的內容在全部讀完後才確定：補上出場順序、參加分區與獎項（照清單的順序）
  const ordered = [...sessions.values()]
  let next = 0
  const filled = draws.map((draw): DrawPlan => {
    if (draw.kind !== 'relay') return draw
    const session = ordered[next++]
    const items = [...session.items].reverse()
    return { kind: 'relay', title: session.title, order: session.order ?? 'relay', zone: sessionZone(items), prizeIds: items.map(({ prize }) => prize.id) }
  })
  return { draws: filled, warnings }
}

/** 這個環節一輪最多抽幾位：分開抽是份數最多的那一種獎品，接力一次一位 */
function roundSize(draw: DrawPlan, prizes: readonly Prize[]): number {
  if (draw.kind !== 'lottery') return 1
  const prize = prizes.find((p) => p.id === draw.prizeId)!
  if (draw.eachGift) return Math.min(BATCH_LIMIT, Math.max(1, ...(prize.giftItems ?? []).map((gift) => gift.qty)))
  return draw.batch ?? slotsOf(prize)
}

export function planPrizes(sheet: SheetRows, spelling: Spelling, newId: () => string): PrizePart | string {
  const read = readPrizeRows(sheet, spelling)
  if (typeof read === 'string') return read
  const planned: Planned[] = []
  for (const draft of read.drafts) {
    const prize = toPrize(draft, newId)
    if (typeof prize === 'string') return prize
    planned.push({ draft, prize })
  }
  const flow = planDraws(planned, `「${sheet.name}」工作表`)
  if (typeof flow === 'string') return flow
  const prizes = planned.map(({ prize }) => prize)
  return { prizes, draws: flow.draws, batchMax: Math.max(1, ...flow.draws.map((draw) => roundSize(draw, prizes))), warnings: [...read.warnings, ...flow.warnings] }
}
