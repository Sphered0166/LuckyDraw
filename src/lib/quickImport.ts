/**
 * 快速匯入：把一份 Excel 活頁簿變成「要換上的獎項、抽法、名單、分區與抽獎規則」。
 *
 * 工作表的分工看名稱：
 * - 「說明」：不匯入
 * - 「獎項」：獎項與抽法（quickImportPrizes.ts）。一列一份獎品，同一個獎項寫成好幾列就是「多種獎品」
 * - 「設定」：抽獎規則（quickImportSettings.ts），可以沒有
 * - 其餘每個工作表都是一份名單（quickImportPeople.ts），工作表名稱就是分區；叫「名單」「全部」這類名稱的不分區
 *
 * 這裡只算出計畫，不動資料：畫面先把摘要給人確認，確定後才交給 store 套用。
 * 檔案裡沒有的部分（只有獎項、或只有名單）回傳 null，代表維持目前的設定。
 */

import type { DrawSettings, EventFlow, Person, Prize, RosterSettings } from '../store/types'
import { zonesOf } from './zones.ts'
import { canJoin, fillableSlots, slotsOf } from './slotCheck.ts'
import { planPeople } from './quickImportPeople.ts'
import { PRIZE_LIMITS, planPrizes, type DrawPlan } from './quickImportPrizes.ts'
import { describeSettings, planSettings, type ImportedSettings } from './quickImportSettings.ts'
import { listSome, sheetKey, zoneSpelling, type SheetRows } from './quickImportShared.ts'

export type { SheetRows, DrawPlan, ImportedSettings }

export type QuickImportSummary = {
  prizes: number
  /** 今晚會抽出幾個名額：每個獎項 min(數量, 最大抽出量) 的總和 */
  slots: number
  /** 接力抽獎有幾場 */
  relays: number
  people: number
  unzoned: number
  zones: { name: string; count: number }[]
}

export type QuickImportPlan = {
  prizes: Prize[] | null
  /** 流程裡的抽獎環節，照現場抽的順序；沒有獎項時是 null */
  draws: DrawPlan[] | null
  /** 一般抽獎裡一輪最多要抽幾位（「每輪人數上限」不夠時要調高）；沒有獎項時是 null */
  batchMax: number | null
  people: Person[] | null
  roster: RosterSettings | null
  /** 「設定」工作表裡有填的抽獎規則；沒有時是 null */
  settings: ImportedSettings | null
  warnings: string[]
  summary: QuickImportSummary
}

export type QuickImportResult = { ok: true; plan: QuickImportPlan } | { ok: false; reason: string }

/** 目前的設定裡和匯入有關的部分 */
export type QuickImportContext = {
  /** 只匯入獎項時，開放分區要對到已經有的分區寫法 */
  zones?: readonly string[]
  /** 目前的「每人最多中獎次數」；檔案沒有另外設定時用它檢查名額抽不抽得滿 */
  maxWins?: number
}

export const QUICK_IMPORT_LIMITS = { ...PRIZE_LIMITS, people: 20000, zones: 50 }

const GUIDE_SHEETS = new Set(['說明', '使用說明', '填寫說明', '範本說明', '說明頁', 'readme', 'guide'].map(sheetKey))
const PRIZE_SHEETS = new Set(['獎項', '獎項設定', '獎項清單', '獎品', '獎品清單', '獎項與獎品', 'prizes', 'prize'].map(sheetKey))
const SETTING_SHEETS = new Set(['設定', '抽獎規則', '抽獎設定', '規則', '規則設定', 'settings'].map(sheetKey))

/* ------------------------------------------------------------------ */
/* 獎項和名單對不對得起來                                               */
/* ------------------------------------------------------------------ */

/** 獎項和名單對不起來的地方：不擋匯入，但要讓人在確認前看到 */
function crossWarnings(prizes: readonly Prize[], people: readonly Person[], maxWins: number): string[] {
  const warnings: string[] = []
  const perPerson = Math.max(1, Math.floor(maxWins) || 1)
  let explained = 0
  for (const prize of prizes) {
    const empty = (prize.zones ?? []).filter((zone) => zone && !people.some((p) => zonesOf(p).includes(zone)))
    if (empty.length) warnings.push(`「${prize.name}」開放的分區「${listSome(empty)}」在名單裡沒有人`)
    const slots = slotsOf(prize)
    const eligible = people.filter((p) => canJoin(p, prize)).length
    if (eligible >= slots) continue
    // 每人可以中好幾次時，同一批人分幾輪還是抽得完；抽不滿的只有超過「人數 × 次數」的部分
    const reachable = eligible * perPerson
    const lead = `「${prize.name}」要抽出 ${slots} 個名額，但能抽的只有 ${eligible} 人`
    if (reachable >= slots) warnings.push(`${lead}：要分幾輪才抽得完，而且同一個人會重複抽中這個獎`)
    else warnings.push(perPerson > 1 ? `${lead}（每人最多中獎 ${perPerson} 次，最多抽出 ${reachable} 個）` : lead)
    explained += Math.max(0, slots - reachable)
  }
  // 分區重疊：每個獎項各自看都夠人，合起來卻不夠（同一批人要分給好幾個獎項）
  const total = prizes.reduce((sum, prize) => sum + slotsOf(prize), 0)
  const fillable = fillableSlots(prizes, people, maxWins)
  if (total - fillable > explained) {
    warnings.push(`獎項合計要抽出 ${total} 個名額，但照各獎項的開放分區與「每人最多中獎 ${maxWins} 次」，最多只抽得出 ${fillable} 個（同一批人同時能抽好幾個獎項時，中過就不能再抽）`)
  }
  return warnings
}

function summarize(plan: Pick<QuickImportPlan, 'prizes' | 'draws' | 'people' | 'roster'>): QuickImportSummary {
  const list = plan.people ?? []
  return {
    prizes: plan.prizes?.length ?? 0,
    slots: (plan.prizes ?? []).reduce((sum, prize) => sum + slotsOf(prize), 0),
    relays: (plan.draws ?? []).filter((draw) => draw.kind === 'relay').length,
    people: list.length,
    unzoned: list.filter((p) => !zonesOf(p).length).length,
    zones: (plan.roster?.zones ?? []).map((name) => ({ name, count: list.filter((p) => zonesOf(p).includes(name)).length })),
  }
}

/* ------------------------------------------------------------------ */
/* 組合                                                                 */
/* ------------------------------------------------------------------ */

const onlyOne = (sheets: readonly SheetRows[], what: string) =>
  sheets.length > 1 ? `${what}工作表只能有一個，這個檔案有 ${sheets.length} 個（${sheets.map((s) => `「${s.name}」`).join('、')}）` : null

/**
 * @param newId   產生獎項與獎品的編號（由呼叫端提供，測試時可以固定）
 * @param current 目前的設定：已經有的分區（檔案裡沒有名單時，獎項的開放分區對到這裡的寫法）與每人最多中獎次數
 */
export function planQuickImport(sheets: readonly SheetRows[], newId: () => string, current: QuickImportContext = {}): QuickImportResult {
  const usable = sheets.filter((sheet) => !GUIDE_SHEETS.has(sheetKey(sheet.name)))
  const prizeSheets = usable.filter((sheet) => PRIZE_SHEETS.has(sheetKey(sheet.name)))
  const settingSheets = usable.filter((sheet) => SETTING_SHEETS.has(sheetKey(sheet.name)))
  const tooMany = onlyOne(prizeSheets, '獎項') ?? onlyOne(settingSheets, '設定')
  if (tooMany) return { ok: false, reason: tooMany }
  const peopleSheets = usable.filter((sheet) => !prizeSheets.includes(sheet) && !settingSheets.includes(sheet))

  // 名單先讀：分區的寫法以名單（工作表名稱）為準，獎項裡只差大小寫、全半形的寫法併過去
  const spelling = zoneSpelling()
  const part = planPeople(peopleSheets, spelling, QUICK_IMPORT_LIMITS.people)
  if (typeof part === 'string') return { ok: false, reason: part }
  const people = part && part.people.length ? part.people : null
  // 沒有要換名單：分區照目前的
  if (!people) for (const zone of current.zones ?? []) if (zone) spelling.of(zone)

  const planned = prizeSheets.length ? planPrizes(prizeSheets[0], spelling, newId) : null
  if (typeof planned === 'string') return { ok: false, reason: planned }
  const prizes = planned?.prizes ?? null
  if (!prizes && !people) {
    const skipped = part?.warnings.length ? `（${part.warnings.join('；')}）` : ''
    return { ok: false, reason: `這個檔案裡沒有可以匯入的獎項或名單${skipped}。請下載範本，照範本的工作表填寫` }
  }
  const rules = settingSheets.length ? planSettings(settingSheets[0]) : null
  if (typeof rules === 'string') return { ok: false, reason: rules }
  const settings = rules && Object.keys(rules.settings).length ? rules.settings : null

  const prizeOnlyZones = (prizes ?? []).flatMap((p) => p.zones ?? []).filter(Boolean)
  const roster = people && part
    ? { ...part.roster, zones: [...new Set([...part.roster.zones, ...prizeOnlyZones])] }
    : null
  // 只有獎項工作表時沒有名單可以對照，開放分區寫了幾種一樣要算
  const zoneCount = roster ? roster.zones.length : new Set(prizeOnlyZones).size
  if (zoneCount > QUICK_IMPORT_LIMITS.zones) {
    return { ok: false, reason: `分區有 ${zoneCount} 個，最多 ${QUICK_IMPORT_LIMITS.zones} 個` }
  }
  const maxWins = settings?.maxWinsPerPerson ?? current.maxWins ?? 1
  const warnings = [
    ...(part?.warnings ?? []),
    ...(planned?.warnings ?? []),
    ...(rules?.warnings ?? []),
    ...(prizes && people ? crossWarnings(prizes, people, maxWins) : []),
  ]
  const core = { prizes, draws: planned?.draws ?? null, people, roster }
  return { ok: true, plan: { ...core, batchMax: planned?.batchMax ?? null, settings, warnings, summary: summarize(core) } }
}

/* ------------------------------------------------------------------ */
/* 確認視窗的說明                                                       */
/* ------------------------------------------------------------------ */

const MAX_SHOWN_WARNINGS = 8

type CurrentData = {
  prizes: readonly Prize[]
  people: readonly Person[]
  flow?: Pick<EventFlow, 'steps'>
  draw?: Pick<DrawSettings, 'batchMax' | 'maxWinsPerPerson'>
}

/** 只換名單時，流程裡留下來的接力環節指定的分區在新名單沒有人 */
function relayWarnings(flow: Pick<EventFlow, 'steps'> | undefined, people: readonly Person[]): string[] {
  return (flow?.steps ?? [])
    .filter((step) => step.kind === 'relay' && step.relay?.zone && !people.some((p) => zonesOf(p).includes(step.relay!.zone!)))
    .map((step) => `接力環節「${step.title.trim() || '接力抽獎'}」指定的分區「${step.relay!.zone}」在名單裡沒有人`)
}

/** 怎麼抽的一行摘要：幾場接力、哪些獎項分幾輪 */
function drawLine(plan: QuickImportPlan): string | null {
  const names = new Map((plan.prizes ?? []).map((p) => [p.id, p]))
  const split = (plan.draws ?? []).flatMap((draw) => (draw.kind === 'lottery' && draw.batch ? [`「${names.get(draw.prizeId)?.name}」每輪 ${draw.batch} 位`] : []))
  const relays = (plan.draws ?? []).flatMap((draw) =>
    draw.kind === 'relay' ? [`接力抽獎${draw.title ? `「${draw.title}」` : ''}（${draw.prizeIds.map((id) => names.get(id)?.name).join('、')}）`] : [],
  )
  const each = (plan.draws ?? []).flatMap((draw) => (draw.kind === 'lottery' && draw.eachGift ? [`「${names.get(draw.prizeId)?.name}」每種獎品分開抽`] : []))
  const parts = [...relays, ...split, ...each]
  return parts.length ? `抽法：${parts.join('；')}；其餘獎項一次抽完。` : null
}

/**
 * 確認視窗裡的說明。只換其中一部分時，另一部分沿用目前的資料，
 * 兩邊對不起來的地方（例如留下來的獎項限定的分區，新名單裡沒有人）也一併提醒。
 */
export function describePlan(plan: QuickImportPlan, current: CurrentData): string {
  const { summary } = plan
  const zoneText = [...summary.zones.filter((z) => z.count > 0).map((z) => `${z.name} ${z.count} 人`), ...(summary.unzoned ? [`未分區 ${summary.unzoned} 人`] : [])].join('、')
  const prizeLine = plan.prizes
    ? `獎項：換成檔案裡的 ${summary.prizes} 個獎項（共抽出 ${summary.slots} 個名額）。目前的 ${current.prizes.length} 個獎項與流程裡的抽獎環節會被取代，簡報等其他環節留著。`
    : `獎項：檔案裡沒有「獎項」工作表，維持目前的 ${current.prizes.length} 個獎項。`
  const peopleLine = plan.people
    ? `名單：換成檔案裡的 ${summary.people} 人${zoneText ? `（${zoneText}）` : ''}。目前的 ${current.people.length} 人與分區設定會被取代。`
    : `名單：檔案裡沒有名單工作表，維持目前的 ${current.people.length} 人。`
  const ruleText = plan.settings ? describeSettings(plan.settings) : ''
  const currentMax = current.draw?.batchMax
  const raise = plan.batchMax !== null && currentMax !== undefined && plan.batchMax > currentMax
    ? `「每輪人數上限」會從 ${currentMax} 人調高到 ${plan.batchMax} 人（檔案裡有一輪要抽 ${plan.batchMax} 位的獎項）。`
    : ''
  const ruleLine = ruleText || raise ? `抽獎規則：${[ruleText && `${ruleText}。`, raise].filter(Boolean).join('')}` : null

  const mixed = Boolean(plan.prizes) !== Boolean(plan.people)
  const maxWins = plan.settings?.maxWinsPerPerson ?? current.draw?.maxWinsPerPerson ?? 1
  const warnings = [
    ...plan.warnings,
    ...(mixed ? crossWarnings(plan.prizes ?? current.prizes, plan.people ?? current.people, maxWins) : []),
    ...(plan.people && !plan.prizes ? relayWarnings(current.flow, plan.people) : []),
  ]
  const shown = warnings.slice(0, MAX_SHOWN_WARNINGS).map((w) => `· ${w}`)
  const more = warnings.length > shown.length ? [`· 另外還有 ${warnings.length - shown.length} 項`] : []
  const notes = warnings.length ? ['', '請留意：', ...shown, ...more] : []
  const lines = [prizeLine, drawLine(plan), peopleLine, ruleLine].filter((line): line is string => !!line)
  return [...lines, ...notes, '', '接力抽獎的進度會清掉。此操作無法復原，建議先用下方的「匯出備份」留一份目前的資料。'].join('\n')
}
