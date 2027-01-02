import { create } from 'zustand'
import type {
  AudioSettings,
  BackgroundSettings,
  DrawSettings,
  EventFlow,
  FlowDeck,
  LotteryData,
  Person,
  Prize,
  RelayConfig,
  RosterSettings,
  FlowSlidePage,
  FlowStep,
  StageCopy,
  VoidedRecord,
  WinRecord,
} from './types'
import { activeFlowStep, endingStep, isDrawStep, normalizePages, placePrizeStep, prizeStep, sourcePagesOf, stepOfPrize, stepPrizeIds, swapPrizeSteps, unplacedPrizes } from '../lib/flow'
import { resolvePrizeEffect } from '../lib/prizeEffect'
import { prizePool, winCountMap } from '../lib/prizePool'
import { listZones, normalizePrizeZones, parseZones, zonesOf } from '../lib/zones'
import { adoptZones, buildPerson, checkZoneName, editPerson, DEFAULT_ROSTER, mergeRoster, planZoneRename, renameZoneIn, zoneUsage, type PersonInput, type PersonResult } from '../lib/roster'
import { demoPeople } from '../lib/csv'
import { uid } from '../lib/random'
import { checkGiftItems, giftProgress, giftTotal, isMultiGift, normalizeGiftItems, type GiftProgress } from '../lib/gifts'
import { planVoid, type VoidOptions } from '../lib/voidPlan'
import { DEFAULT_COPY } from '../lib/theme'
import { BATCH_LIMIT, MAX_WINS_LIMIT } from '../lib/drawLimits'
import { WINNER_SORTS } from '../lib/winnerPages'
import type { DrawPlan } from '../lib/quickImportPrizes'
import type { ImportedSettings } from '../lib/quickImportSettings'

/** 離線備援用的 localStorage key（同時也是舊版本的儲存位置，做了相容讀取） */
export const STORAGE_KEY = 'lucky-night-v1'

/** 用戶端標識：區分「大螢幕」和「管理端」兩個視窗 */
export const CLIENT_ID = uid()

export const DEFAULT_PRIZES: Prize[] = [
  { id: 'p1', name: '特等獎', gift: '年度驚喜大獎', total: 1, maxDraw: 1 },
  { id: 'p2', name: '一等獎', gift: '高階平板電腦', total: 3, maxDraw: 3 },
  { id: 'p3', name: '二等獎', gift: '無線降噪耳機', total: 10, maxDraw: 10 },
  { id: 'p4', name: '三等獎', gift: '新年心意禮盒', total: 30, maxDraw: 30 },
]

/** 流程還沒開始的位置 */
const FLOW_NOT_STARTED = { activeStepId: null, slideIndex: 0 }
const DEFAULT_FLOW: EventFlow = { steps: [], ...FLOW_NOT_STARTED }

const DEFAULT_AUDIO: AudioSettings = {
  bgmEnabled: false,
  bgmVolume: 0.45,
  bgmLoop: true,
  bgmAssetId: null,
  bgmName: '',
  bgmAutoplay: true,
  sfxEnabled: true,
  sfxVolume: 0.7,
  rollSfx: 'tick',
  winSfx: 'fanfare',
}

const DEFAULT_BACKGROUND: BackgroundSettings = {
  presetId: 'violet',
  imageAssetId: null,
  imageName: '',
  imageOpacity: 100,
  imageBlur: 0,
  dim: 0,
  spotlight: true,
}

const DEFAULT_DRAW: DrawSettings = {
  batchMax: 30,
  rollInterval: 90,
  autoStopSeconds: 0,
  maxWinsPerPerson: 1,
  revealDelay: 90,
  confetti: true,
  soundOnDraw: true,
  deptCoverage: true,
}

/** 無後端時的備援初始資料（有後端時以 data/*.json 為準） */
export function initialData(): LotteryData {
  return {
    copy: { ...DEFAULT_COPY },
    people: demoPeople(300),
    prizes: DEFAULT_PRIZES.map((p) => ({ ...p })),
    records: [],
    voided: [],
    audio: { ...DEFAULT_AUDIO },
    background: { ...DEFAULT_BACKGROUND },
    draw: { ...DEFAULT_DRAW },
    selectedPrizeId: 'p4',
    batch: 30,
    flow: normalizeFlow(DEFAULT_FLOW, DEFAULT_PRIZES),
    roster: { ...DEFAULT_ROSTER },
  }
}

function clampBatch(n: number, draw: DrawSettings): number {
  const max = Math.max(1, Math.floor(draw.batchMax))
  return Math.max(1, Math.min(max, Math.floor(Number(n) || 1)))
}

/* ------------------------------------------------------------------ */
/* 派生計算（大螢幕與管理端共用同一套口徑）                                 */
/* ------------------------------------------------------------------ */

/**
 * 抽獎口徑計算所需的最小資料切片。`LotteryData`（乃至整個 store）天然滿足它，
 * 所以這些函式既能被頁面直接呼叫，也能被只拿到區域性資料的場景沿用。
 */
export type BatchScope = Pick<LotteryData, 'prizes' | 'records' | 'people' | 'draw'> & { flow?: EventFlow }

export function prizeById(data: BatchScope, id: string): Prize | undefined {
  return data.prizes.find((p) => p.id === id)
}

export function currentPrize(data: LotteryData): Prize {
  return prizeById(data, data.selectedPrizeId) ?? data.prizes[0]
}

export function usedCount(data: BatchScope, prizeId: string): number {
  return data.records.filter((r) => r.prizeId === prizeId).length
}

/**
 * 補齊獎項缺失的 maxDraw（老版本 data/prizes.json 裡沒有這個欄位）。
 * 沒有值或值非法時退回 total，保證「預設與獎品數量一致」。
 */
export function normalizePrizes(prizes: readonly Prize[]): Prize[] {
  return prizes.map(({ giftItems: rawItems, zones: rawZones, ...p }) => {
    const zones = normalizePrizeZones(rawZones)
    const giftItems = normalizeGiftItems(rawItems)
    const total = giftItems
      ? giftTotal(giftItems)
      : Number.isFinite(p.total) ? Math.max(1, Math.floor(p.total)) : 1
    const maxDraw = !giftItems && Number.isFinite(p.maxDraw) ? Math.max(1, Math.floor(p.maxDraw)) : total
    return {
      ...p,
      total,
      maxDraw,
      ...(giftItems ? { giftItems } : {}),
      ...(zones ? { zones } : {}),
      ...(p.effect ? { effect: resolvePrizeEffect(p) } : {}),
    }
  })
}

/**
 * 該獎項實際可抽出的名額上限 = min(獎品總數, 最大抽出量)。
 *
 * 兩個欄位的職責不同：total 是「準備了多少獎品」，maxDraw 是「今晚最多抽多少個」。
 * 取 min 而不是直接用 maxDraw，是為了防止把 maxDraw 設得比庫存還大。
 * 這裡對 maxDraw 缺失做了備援，即使資料沒經過 normalizePrizes 也不會算出 NaN。
 */
export function prizeLimit(prize: Prize): number {
  const total = Math.max(1, Math.floor(prize.total) || 1)
  const cap = Number.isFinite(prize.maxDraw) ? Math.floor(prize.maxDraw) : total
  return Math.max(0, Math.min(total, cap))
}

export function remainingOf(data: BatchScope, prizeId: string): number {
  const prize = prizeById(data, prizeId)
  if (!prize) return 0
  return Math.max(0, prizeLimit(prize) - usedCount(data, prizeId))
}

/**
 * 「本輪抽取」人數該自動取多少 —— 等於該獎項還能抽幾個。
 *
 * 這個數字天然跟著獎項走：切到三等獎就該是 30、切到特等獎就該是 1，
 * 否則每換一個獎項都要在大螢幕上連點幾十下「＋」。結果還會受
 * 「每輪人數上限」與抽獎池剩餘人數約束，最後由 clampBatch 收進 [1, batchMax]。
 * 流程裡替這個獎項設定了「每輪抽幾位」時，以設定為準——不論現在是否正停在那個環節：
 * 剛啟動、或停在簡報環節時直接按開始，也要照設定的人數抽。
 */
export function autoBatchFor(data: BatchScope, prizeId: string): number {
  return clampBatch(Math.min(perRoundOf(data, prizeId) ?? Infinity, drawableCount(data, prizeId)), data.draw)
}

/** 流程替這個獎項設定的「每輪抽幾位」；沒排進流程、不是一般抽獎或設為一次抽完時沒有值 */
function perRoundOf(data: BatchScope, prizeId: string): number | undefined {
  const step = data.flow ? stepOfPrize(data.flow, prizeId) : null
  if (step?.kind !== 'lottery') return undefined
  return giftOnTurn(data, prizeId)?.left ?? step.batch
}

/** 設為「每種獎品分開抽」時，現在輪到的那一種獎品；其他抽法或全部抽完時為 null */
export function giftOnTurn(data: BatchScope, prizeId: string): GiftProgress | null {
  const step = data.flow ? stepOfPrize(data.flow, prizeId) : null
  const prize = prizeById(data, prizeId)
  if (step?.kind !== 'lottery' || !step.eachGift || !prize) return null
  return giftProgress(prize, data.records).find((gift) => gift.left > 0) ?? null
}

/** 這個獎項的下一輪最多能抽幾位：剩餘名額、抽獎池，分開抽時再加上這一種獎品剩下的份數 */
export function drawableCount(data: BatchScope, prizeId: string): number {
  return Math.min(remainingOf(data, prizeId), drawPool(data, prizeById(data, prizeId)).length, giftOnTurn(data, prizeId)?.left ?? Infinity)
}

type BatchState = BatchScope & Pick<LotteryData, 'selectedPrizeId' | 'batch'>

/**
 * 名單、獎品數量或中獎記錄變動之後的「本輪抽取」，讓畫面上的數字和實際會抽出的人數一致。
 * 原本就是跟著名額走的（沒有手動調過）繼續跟著；主持人手動調過的保留，只收斂到還抽得出來的人數。
 * @param before 變動前的資料（含當時的本輪人數）
 * @param after  變動後的資料
 */
export function followBatch(before: BatchState, after: BatchScope): number {
  const id = before.selectedPrizeId
  if (before.batch === autoBatchFor(before, id)) return autoBatchFor(after, id)
  return clampBatch(Math.min(before.batch, drawableCount(after, id)), after.draw)
}

/**
 * 一輪抽完之後的「本輪抽取」。流程設定了每輪人數時回到設定——
 * 臨時調整、作廢後只重抽幾位都只用一輪；沒有設定時同 followBatch。
 */
function batchAfterRound(before: BatchState, after: BatchScope): number {
  const id = before.selectedPrizeId
  return perRoundOf(after, id) === undefined ? followBatch(before, after) : autoBatchFor(after, id)
}

/** 部門保底是否生效：規則有開，而且這次名單有部門欄 */
export function deptCoverageOn(data: Pick<LotteryData, 'draw' | 'roster'>): boolean {
  return data.draw.deptCoverage !== false && data.roster.hasDept
}

export { winCountMap }

/**
 * 某獎項的抽獎池（規則見 lib/prizePool）。
 * 必須明確傳入獎項，避免漏掉分區限制；傳 null 代表不限獎項，只用於統計。
 */
export function drawPool(data: BatchScope, prize: Prize | null | undefined): Person[] {
  return prizePool(data.people, data.records, data.draw.maxWinsPerPerson, prize)
}

export function winnerIds(records: readonly WinRecord[]): Set<string> {
  return new Set(records.map((r) => r.person.id))
}

export function roundCount(records: readonly WinRecord[]): number {
  return new Set(records.map((r) => r.round)).size
}

/**
 * 來源頁清單：已存在的照抄，缺漏的按「整份 deck 順序頁」補上。
 * 保證 slideAssetIds 裡的每一頁都能在選頁面板裡被勾到 / 取消。
 */
function normalizeStepPages(step: FlowStep, slideAssetIds: string[]): FlowSlidePage[] {
  const pages = normalizePages(step.sourcePages)
  const known = new Set(pages.map((page) => page.assetId))
  const deck = typeof step.pptxAssetId === 'string' && step.pptxAssetId ? step.pptxAssetId : null
  slideAssetIds.forEach((assetId, index) => {
    if (known.has(assetId)) return
    pages.splice(index, 0, { assetId, pptxAssetId: deck, pptxPage: deck ? index + 1 : null })
  })
  return pages
}

/** 素材庫：老資料裡環節自帶的 deck 也補進來，後續環節才能直接沿用同一份 PPT 的其它頁 */
function normalizeDecks(flow: EventFlow, steps: FlowStep[]): FlowDeck[] {
  const decks: FlowDeck[] = []
  const seen = new Set<string>()
  for (const raw of Array.isArray(flow.decks) ? flow.decks : []) {
    if (!raw || typeof raw.id !== 'string' || !raw.id) continue
    const pages = normalizePages(raw.pages)
    if (!pages.length) continue
    const pptxAssetId = typeof raw.pptxAssetId === 'string' && raw.pptxAssetId ? raw.pptxAssetId : null
    decks.push({
      id: raw.id,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'PPT 素材',
      pptxAssetId,
      pages,
    })
    if (pptxAssetId) seen.add(pptxAssetId)
  }
  for (const step of steps) {
    if (step.kind !== 'slides') continue
    const deck = typeof step.pptxAssetId === 'string' && step.pptxAssetId ? step.pptxAssetId : null
    if (!deck || seen.has(deck)) continue
    const pages = sourcePagesOf(step).filter((page) => page.pptxAssetId === deck && page.pptxPage)
    if (!pages.length) continue
    decks.push({ id: `deck-${deck}`, name: step.title || 'PPT 素材', pptxAssetId: deck, pages })
    seen.add(deck)
  }
  return decks
}

function normalizeRelayConfig(raw: Partial<RelayConfig> | undefined, prizes: readonly Prize[]): RelayConfig {
  const order = raw?.order
  const ids = Array.isArray(raw?.prizeIds) ? raw.prizeIds : []
  return {
    order: order === 'list' || order === 'shuffle' ? order : 'relay',
    zone: typeof raw?.zone === 'string' ? raw.zone : null,
    prizeIds: prizes.filter((p) => ids.includes(p.id)).map((p) => p.id),
  }
}

/** 舊版會把當時的獎項名稱抄進標題，獎項改名後就對不上；改成留白，直接顯示獎項名稱 */
const AUTO_TITLE = /^抽獎( · .*|環節)$/

/** 環節要抽的獎項已經全部不存在（刪掉了，或匯入的獎項換了一批）：留著只是抽不了的空環節 */
function prizeGone(step: FlowStep, prizes: readonly Prize[]): boolean {
  const ids = Array.isArray(step.relay?.prizeIds) || step.kind !== 'relay' ? stepPrizeIds(step) : []
  return ids.length > 0 && !ids.some((id) => prizes.some((p) => p.id === id))
}

const STEP_KINDS: readonly FlowStep['kind'][] = ['slides', 'lottery', 'relay', 'interlude', 'ending']

function normalizeFlow(input: EventFlow | undefined, prizes: readonly Prize[]): EventFlow {
  const flow: EventFlow = input && Array.isArray(input.steps) ? input : DEFAULT_FLOW
  const legacy = !flow.prizesLoaded
  const steps: FlowStep[] = flow.steps
    .filter((step): step is FlowStep => !!step && typeof step.id === 'string')
    // 接力正在進行的那一步不動，由主持人自己離開
    .filter((step) => !prizeGone(step, prizes) || (step.kind === 'relay' && step.id === flow.activeStepId))
    .map((step) => {
      const slideAssetIds = Array.isArray(step.slideAssetIds)
        ? step.slideAssetIds.filter((id): id is string => typeof id === 'string')
        : []
      const title = typeof step.title === 'string' ? step.title : ''
      const batch = Math.floor(Number(step.batch) || 0)
      return {
        id: step.id,
        title: legacy && step.kind === 'lottery' && step.prizeId && AUTO_TITLE.test(title) ? '' : title,
        kind: STEP_KINDS.includes(step.kind) ? step.kind : 'interlude',
        slideAssetIds,
        sourcePages: normalizeStepPages(step, slideAssetIds),
        pptxAssetId: typeof step.pptxAssetId === 'string' ? step.pptxAssetId : null,
        nativePlayback: typeof step.pptxAssetId === 'string' && step.nativePlayback !== false,
        startSlideIndex: Math.max(0, Math.min(
          Math.max(0, slideAssetIds.length - 1),
          Math.floor(Number(step.startSlideIndex) || 0),
        )),
        prizeId: typeof step.prizeId === 'string' && prizes.some((p) => p.id === step.prizeId)
          ? step.prizeId
          : null,
        ...(step.kind === 'relay' ? { relay: normalizeRelayConfig(step.relay, prizes) } : {}),
        ...(step.show === true && isDrawStep(step) ? { show: true } : {}),
        ...(step.kind === 'lottery' && step.eachGift === true ? { eachGift: true } : step.kind === 'lottery' && batch > 0 ? { batch } : {}),
      }
    })
  // 獎項清單由大獎排到小獎，現場通常由小獎抽到大獎，所以倒著排
  if (legacy) steps.push(...unplacedPrizes({ ...flow, steps }, prizes).reverse().map((p) => prizeStep(p.id)))
  // 抽獎結束頁只有一個，而且固定在最後：不論新環節是怎麼加進來的，都排在它前面
  const ending = steps.find((step) => step.kind === 'ending') ?? (flow.endingLoaded ? null : endingStep())
  const ordered = [...steps.filter((step) => step.kind !== 'ending'), ...(ending ? [ending] : [])]
  const decks = normalizeDecks(flow, steps)
  const active = activeFlowStep({ ...flow, steps: ordered, decks })
  const maxSlide = active?.kind === 'slides' ? Math.max(0, active.slideAssetIds.length - 1) : 0
  return {
    steps: ordered,
    activeStepId: active?.id ?? null,
    slideIndex: Math.max(0, Math.min(maxSlide, Math.floor(Number(flow.slideIndex) || 0))),
    prizesLoaded: true,
    endingLoaded: true,
    decks,
  }
}

/* ------------------------------------------------------------------ */
/* Store                                                              */
/* ------------------------------------------------------------------ */

type Actions = {
  setCopy: (patch: Partial<StageCopy>) => void
  addPeople: (people: Person[]) => number
  /** 批次設定分區（工號 → 該員的所有分區，空陣列代表取消分區），回傳實際變更人數 */
  setPeopleZones: (zones: ReadonlyMap<string, readonly string[]>) => number
  /** 限定獎項可參加的分區；undefined 代表所有人 */
  setPrizeZones: (id: string, zones: string[] | undefined) => void
  removePerson: (id: string) => { ok: boolean; reason?: string }
  /** 一次移除多人（例如示範資料）；已有中獎記錄的人不移除。回傳實際移除的人數 */
  removePeople: (ids: readonly string[]) => number
  /**
   * 匯入時換掉名單：移除一批人、加入一批人，當成一次變動。
   * 分兩次做的話，中途名單變空會把手動調過的「本輪抽取」重設。已有中獎記錄的人不移除。
   */
  swapPeople: (removeIds: readonly string[], add: readonly Person[]) => { removed: number; added: number }
  /** 單筆新增人員；已在名單中或資料不完整時不加入，回傳原因 */
  addPerson: (input: PersonInput) => PersonResult
  /** 修改一個人的姓名、部門、工號；已有中獎記錄的人不能改工號 */
  updatePerson: (id: string, input: PersonInput) => PersonResult
  /** 名單有沒有工號、部門欄 */
  updateRoster: (patch: Partial<Pick<RosterSettings, 'hasId' | 'hasDept'>>) => void
  addZone: (name: string) => { ok: boolean; reason?: string }
  /** 刪除分區並把人移出；還有獎項或接力環節限定這個分區時不刪 */
  removeZone: (zone: string) => { ok: true; people: number } | { ok: false; reason: string }
  /** 分區改名：名單、獎項、分區清單與接力環節一起換；people 是屬於這個分區的人數 */
  renameZone: (from: string, name: string) => { ok: true; people: number } | { ok: false; reason: string }
  clearPending: () => number
  loadDemo: (replace: boolean) => void
  savePrizes: (prizes: Prize[]) => { ok: boolean; reason?: string }
  addPrize: () => Prize
  removePrize: (id: string) => { ok: boolean; reason?: string }
  /**
   * 獎項往上（-1）或往下（1）移一格，到頭了回傳 false。
   * 流程裡這兩個獎項還是照清單順序排的話跟著對調；主持人自己排過的不動
   */
  movePrize: (id: string, delta: -1 | 1) => boolean
  pushRecords: (records: WinRecord[]) => void
  /**
   * 作廢中獎記錄：名額退回、留在作廢清單。只給沒有後端的離線模式用；
   * 有後端時請走 lib/voidRequest 交給伺服器，才不會用這台較舊的記錄蓋掉別台剛抽出的得主。
   */
  voidRecords: (ids: readonly string[], options?: VoidOptions) => { ok: true; count: number; removedPeople: number } | { ok: false; reason: string }
  clearRecords: () => void
  updateAudio: (patch: Partial<AudioSettings>) => void
  updateBackground: (patch: Partial<BackgroundSettings>) => void
  updateDraw: (patch: Partial<DrawSettings>) => void
  setSelectedPrize: (id: string) => void
  /** 把「本輪抽取」對齊到目前獎項的可用名額（大螢幕載入完資料後呼叫一次） */
  syncBatchToPrize: () => void
  setBatch: (n: number) => void
  setFlow: (flow: EventFlow) => void
  activateFlowStep: (id: string | null, slideIndex?: number) => void
  /**
   * 在目前值上增減。走 store 裡的最新值而不是渲染時的閉包，
   * 避免同一個任務裡連續點「＋」時每次都用同一個舊值算（結果只加 1）。
   */
  stepBatch: (delta: number) => void
  resetAll: () => void
  /** 外部資料（後端 JSON / 備份檔案 / 另一個視窗）合併進 store */
  applyRemote: (patch: Partial<LotteryData>) => void
  /**
   * 快速匯入（Excel）：換上檔案裡的獎項、名單與分區；檔案裡沒有的部分（null）維持原樣。
   * 換了獎項時，流程裡原本的抽獎環節一併拿掉，新獎項排在後面（小獎先抽）；簡報等其他環節留著。
   * 已經有中獎記錄時不能匯入：記錄對應的是原本的獎項與名單。
   */
  quickImport: (plan: QuickImportData) => { ok: boolean; reason?: string }
  /** 匯入備份檔。舊版備份沒有名單設定與作廢清單，回到預設，不沿用目前活動的 */
  importBackup: (data: Partial<LotteryData>) => void
  exportData: () => LotteryData
}

export type QuickImportData = {
  prizes: Prize[] | null
  people: Person[] | null
  roster: RosterSettings | null
  /** 流程裡的抽獎環節，照現場抽的順序；沒給就是每個獎項一個一般抽獎環節、小獎先抽 */
  draws?: readonly DrawPlan[] | null
  /** 一輪最多要抽幾位：「每輪人數上限」比它小就調高 */
  batchMax?: number | null
  /** 要改的抽獎規則 */
  settings?: ImportedSettings | null
}

export type LotteryStore = LotteryData & Actions

export const useStore = create<LotteryStore>()((set, get) => ({
  ...initialData(),

  setCopy: (patch) => set((s) => ({ copy: { ...s.copy, ...patch } })),

  addPeople: (people) => {
    if (!people.length) return 0
    const taken = new Set(get().people.map((p) => p.id))
    const fresh = people.filter((p) => !taken.has(p.id))
    if (fresh.length) {
      set((s) => {
        const next = [...s.people, ...fresh]
        return { people: next, roster: adoptZones(s.roster, fresh), batch: followBatch(s, { ...s, people: next }) }
      })
    }
    return fresh.length
  },

  addPerson: (input) => {
    const s = get()
    const result = buildPerson(input, s.people, s.roster)
    if (!result.ok) return result
    // 和匯入一樣：本輪人數原本跟著可抽人數的繼續跟著，主持人手動調過的不動
    const people = [...s.people, result.person]
    set({ people, roster: adoptZones(s.roster, [result.person]), batch: followBatch(s, { ...s, people }) })
    return result
  },

  updatePerson: (id, input) => {
    const s = get()
    const current = s.people.find((p) => p.id === id)
    if (!current) return { ok: false, reason: '找不到這個人，可能已經被移出名單' }
    const result = editPerson(current, input, s.people, s.roster, s.records.some((r) => r.person.id === id))
    // 分區沒有變，能抽的人數也沒有變，本輪人數不必重算
    if (result.ok) set({ people: s.people.map((p) => (p === current ? result.person : p)) })
    return result
  },

  updateRoster: (patch) => set((s) => ({ roster: { ...s.roster, ...patch } })),

  addZone: (name) => {
    const s = get()
    const checked = checkZoneName(name, listZones(s.people, s.prizes, s.roster.zones))
    if (!checked.ok) return checked
    set({ roster: { ...s.roster, zones: [...s.roster.zones, checked.zone] } })
    return { ok: true }
  },

  renameZone: (from, name) => {
    const s = get()
    const checked = planZoneRename(s, from, name)
    if (!checked.ok) return checked
    if (checked.zone === from) return { ok: true, people: 0 }
    // 誰屬於哪個分區沒有變，能抽的人與「本輪人數」都不必重算
    set(renameZoneIn(s, from, checked.zone))
    return { ok: true, people: zoneUsage(from, s).people }
  },

  removeZone: (zone) => {
    const s = get()
    // 別的視窗可能已經把它改名或刪掉：不能回報成「已刪除」
    if (!zone || !listZones(s.people, s.prizes, s.roster.zones).includes(zone)) {
      return { ok: false, reason: `找不到「${zone}」這個分區，可能已經改名或刪除` }
    }
    const usage = zoneUsage(zone, s)
    if (usage.prizes.length) {
      return { ok: false, reason: `獎項「${usage.prizes.join('、')}」限定了「${zone}」，請先到「分區設定」取消勾選` }
    }
    if (usage.relays.length) {
      return { ok: false, reason: `接力環節「${usage.relays.join('、')}」指定了「${zone}」，請先到「流程編排」改選其他分區` }
    }
    const people = s.people.map((p) => {
      if (!zonesOf(p).includes(zone)) return p
      const { zones: old = [], ...rest } = p
      const zones = old.filter((z) => z !== zone)
      return zones.length ? { ...rest, zones } : rest
    })
    const roster = { ...s.roster, zones: s.roster.zones.filter((z) => z !== zone) }
    set({ people, roster, batch: followBatch(s, { ...s, people }) })
    return { ok: true, people: usage.people }
  },

  setPeopleZones: (zones) => {
    let changed = 0
    const people = get().people.map((p) => {
      const raw = zones.get(p.id)
      if (raw === undefined) return p
      const next = parseZones(raw.join('、'))
      const old = zonesOf(p)
      if (next.length === old.length && next.every((z) => old.includes(z))) return p
      changed++
      const { zones: _old, ...rest } = p
      return next.length ? { ...rest, zones: next } : rest
    })
    // 先把原本用到的分區記進清單：最後一個人移出後，分區仍留在清單裡可以再勾選
    if (changed) {
      set((s) => ({
        people,
        roster: adoptZones(adoptZones(s.roster, s.people), people),
        batch: followBatch(s, { ...s, people }),
      }))
    }
    return changed
  },

  setPrizeZones: (id, zones) =>
    set((s) => {
      const prizes = normalizePrizes(s.prizes.map((p) => (p.id === id ? { ...p, zones } : p)))
      return { prizes, ...(id === s.selectedPrizeId ? { batch: followBatch(s, { ...s, prizes }) } : {}) }
    }),

  removePerson: (id) => {
    const s = get()
    if (s.records.some((r) => r.person.id === id)) {
      return { ok: false, reason: '該成員已有中獎記錄，請先到「中獎記錄」把他的記錄作廢' }
    }
    const people = s.people.filter((p) => p.id !== id)
    set({ people, batch: followBatch(s, { ...s, people }) })
    return { ok: true }
  },

  removePeople: (ids) => {
    const s = get()
    const winners = winnerIds(s.records)
    const leaving = new Set(ids.filter((id) => !winners.has(id)))
    const people = s.people.filter((p) => !leaving.has(p.id))
    if (people.length !== s.people.length) set({ people, batch: followBatch(s, { ...s, people }) })
    return s.people.length - people.length
  },

  swapPeople: (removeIds, add) => {
    const s = get()
    const winners = winnerIds(s.records)
    const leaving = new Set(removeIds.filter((id) => !winners.has(id)))
    const staying = s.people.filter((p) => !leaving.has(p.id))
    const taken = new Set(staying.map((p) => p.id))
    const fresh = add.filter((p) => !taken.has(p.id))
    const removed = s.people.length - staying.length
    if (removed || fresh.length) {
      const people = [...staying, ...fresh]
      set({ people, roster: adoptZones(s.roster, fresh), batch: followBatch(s, { ...s, people }) })
    }
    return { removed, added: fresh.length }
  },

  clearPending: () => {
    const s = get()
    const kept = new Set(s.records.map((r) => r.person.id))
    const people = s.people.filter((p) => kept.has(p.id))
    set({ people, batch: followBatch(s, { ...s, people }) })
    return s.people.length - people.length
  },

  loadDemo: (replace) => {
    const demo = demoPeople(300)
    set((s) => {
      const people = replace ? demo : dedupeAppend(s.people, demo)
      return { people, batch: followBatch(s, { ...s, people }) }
    })
  },

  savePrizes: (prizes) => {
    const s = get()
    if (!prizes.length) return { ok: false, reason: '至少保留一個獎項' }
    for (const p of prizes) {
      if (!p.name.trim()) return { ok: false, reason: '獎項名稱不能為空' }
      if (!p.gift.trim()) return { ok: false, reason: '獎品說明不能為空' }
      const giftProblem = checkGiftItems(p, prizeById(s, p.id), s.records)
      if (giftProblem) return { ok: false, reason: giftProblem }
      if (!Number.isInteger(p.total) || p.total < 1) {
        return { ok: false, reason: '獎品數量必須是大於 0 的整數' }
      }
      if (!Number.isInteger(p.maxDraw) || p.maxDraw < 1) {
        return { ok: false, reason: '最大抽出量必須是大於 0 的整數' }
      }
      const used = usedCount(s, p.id)
      if (p.total < used) return { ok: false, reason: `「${p.name}」獎品數量不能少於已中獎的 ${used} 人` }
      if (p.maxDraw < used) return { ok: false, reason: `「${p.name}」最大抽出量不能少於已中獎的 ${used} 人` }
    }
    // 抽出量超過獎品數量沒有意義，儲存時直接收斂，避免大螢幕算出矛盾的名額
    const normalized = prizes.map((p) => ({ ...p, maxDraw: Math.min(p.maxDraw, p.total) }))
    const nextSelected = normalized.some((p) => p.id === s.selectedPrizeId) ? s.selectedPrizeId : normalized[0].id
    const placed = normalized
      .filter((p) => !prizeById(s, p.id))
      .reduce((flow, p) => placePrizeStep(flow, normalized, prizeStep(p.id)), s.flow)
    const flow = normalizeFlow(placed, normalized)
    // 選中的獎項還在：獎品數量改了，本輪人數跟著變（手動調過的保留）；被刪掉而換了獎項則照新的獎項重算
    const next = { prizes: normalized, flow }
    const batch = nextSelected === s.selectedPrizeId ? followBatch(s, { ...s, ...next }) : autoBatchFor({ ...s, ...next }, nextSelected)
    set({ ...next, selectedPrizeId: nextSelected, batch })
    return { ok: true }
  },

  addPrize: () => {
    const prize: Prize = { id: uid(), name: '新獎項', gift: '幸運好禮', total: 5, maxDraw: 5 }
    set((s) => {
      const prizes = [...s.prizes, prize]
      return { prizes, flow: normalizeFlow(placePrizeStep(s.flow, prizes, prizeStep(prize.id)), prizes) }
    })
    return prize
  },

  removePrize: (id) => {
    const s = get()
    if (s.prizes.length <= 1) return { ok: false, reason: '至少保留一個獎項' }
    if (usedCount(s, id)) return { ok: false, reason: '該獎項已產生中獎記錄，無法刪除' }
    const prizes = s.prizes.filter((p) => p.id !== id)
    const flow = normalizeFlow({ ...s.flow, steps: s.flow.steps.filter((step) => step.kind !== 'lottery' || step.prizeId !== id) }, prizes)
    const nextSelected = s.selectedPrizeId === id ? prizes[0].id : s.selectedPrizeId
    set({ prizes, selectedPrizeId: nextSelected, flow, ...batchAfterSwitch(s, { prizes, flow }, nextSelected) })
    return { ok: true }
  },

  movePrize: (id, delta) => {
    const s = get()
    const from = s.prizes.findIndex((p) => p.id === id)
    const to = from + delta
    if (from < 0 || to < 0 || to >= s.prizes.length) return false
    const prizes = [...s.prizes]
    ;[prizes[from], prizes[to]] = [prizes[to], prizes[from]]
    const top = Math.min(from, to)
    set({ prizes, flow: swapPrizeSteps(s.flow, s.prizes, s.prizes[top].id, s.prizes[top + 1].id) })
    return true
  },

  pushRecords: (records) => set((s) => {
    const next = [...s.records, ...records]
    return { records: next, batch: batchAfterRound(s, { ...s, records: next }) }
  }),

  voidRecords: (ids, options) => {
    const s = get()
    const plan = planVoid(s, ids, options)
    if (!plan) return { ok: false, reason: '找不到這筆中獎記錄，可能已經作廢' }
    const next = { records: plan.records, voided: plan.voided, people: plan.people }
    // 名額退回之後，本輪人數原本跟著名額的繼續跟著；手動調過的不動
    set({ ...next, batch: followBatch(s, { ...s, ...next }) })
    return { ok: true, count: plan.done.length, removedPeople: plan.removedPeople }
  },

  clearRecords: () => set((s) => {
    const records: WinRecord[] = []
    const voided: VoidedRecord[] = []
    // 整場重來：流程也回到還沒開始，否則會停在結束頁動不了，或從中間的環節接下去而跳過它。
    // 本來就不在流程中時不動它，免得多存一次流程
    const flow = s.flow.activeStepId ? { ...s.flow, ...FLOW_NOT_STARTED } : s.flow
    return {
      records,
      voided,
      flow,
      // 清空中獎歷史後，目前獎項重新擁有完整名額；本輪人數同步回該獎項的可抽人數。
      batch: autoBatchFor({ ...s, records, flow }, s.selectedPrizeId),
    }
  }),

  updateAudio: (patch) => set((s) => ({ audio: { ...s.audio, ...patch } })),
  updateBackground: (patch) => set((s) => ({ background: { ...s.background, ...patch } })),
  updateDraw: (patch) =>
    set((s) => {
      const draw = { ...s.draw, ...patch }
      // 每輪上限與中獎次數會改變抽得出幾位：沒手動調過的人數跟著變，調高上限或放寬次數時也要變回來
      if ('batchMax' in patch || 'maxWinsPerPerson' in patch) return { draw, batch: followBatch(s, { ...s, draw }) }
      return { draw }
    }),

  // 換獎項時「本輪抽取」跟著走：切到三等獎就是 30、切到特等獎就是 1。
  // 排在流程裡的獎項請走 lib/flowCue 的 selectPrize，會切到對應環節；這裡絕不改動流程的內容。
  setSelectedPrize: (id) => set((s) => {
    const active = activeFlowStep(s.flow)
    const flow = active?.kind === 'lottery' && active.prizeId !== id ? { ...s.flow, activeStepId: null, slideIndex: 0 } : s.flow
    return { selectedPrizeId: id, flow, batch: autoBatchFor({ ...s, flow }, id) }
  }),

  syncBatchToPrize: () => {
    const s = get()
    const next = autoBatchFor(s, s.selectedPrizeId)
    if (next !== s.batch) set({ batch: next })
  },

  setBatch: (n) => set((s) => ({ batch: clampBatch(n, s.draw) })),
  stepBatch: (delta) => set((s) => ({ batch: clampBatch(s.batch + delta, s.draw) })),
  // 改到選中獎項的「每輪抽幾位」時，本輪人數立刻跟著走；改別的地方則保留手動調過的人數
  setFlow: (input) => set((s) => {
    const flow = normalizeFlow(input, s.prizes)
    if (perRoundOf({ ...s, flow }, s.selectedPrizeId) === perRoundOf(s, s.selectedPrizeId)) return { flow }
    return { flow, batch: autoBatchFor({ ...s, flow }, s.selectedPrizeId) }
  }),
  activateFlowStep: (id, slideIndex = 0) => set((s) => {
    const flow = normalizeFlow({ ...s.flow, activeStepId: id, slideIndex }, s.prizes)
    const step = flow.steps.find((item) => item.id === flow.activeStepId)
    if (step?.kind === 'lottery' && step.prizeId) {
      return {
        flow,
        selectedPrizeId: step.prizeId,
        batch: autoBatchFor({ ...s, flow }, step.prizeId),
      }
    }
    return { flow }
  }),

  resetAll: () => set(initialData()),

  /**
   * 區域性合併外部資料。
   * 只覆蓋傳進來的欄位，未提供的保持原樣；同時對獎項選中項做一次存在性驗證。
   */
  applyRemote: (patch) =>
    set((s) => {
      const people = Array.isArray(patch.people) ? patch.people : s.people
      // 正規化：老版本的 prizes.json 沒有 maxDraw 欄位，在這裡一次性補齊
      const prizes =
        Array.isArray(patch.prizes) && patch.prizes.length ? normalizePrizes(patch.prizes) : s.prizes
      const records = Array.isArray(patch.records) ? patch.records : s.records
      const voided = Array.isArray(patch.voided) ? patch.voided : s.voided
      const mergedDraw = patch.draw ? { ...s.draw, ...patch.draw } : s.draw
      // 老版本的 settings.json 裡沒有 deptCoverage。undefined 是假值，會靜默關掉
      // 部門保底，所以這裡顯式正規化：只有使用者明確關掉（false）才不生效。
      const draw: DrawSettings = { ...mergedDraw, deptCoverage: mergedDraw.deptCoverage !== false }
      const flow = normalizeFlow(patch.flow ?? s.flow, prizes)

      let selectedPrizeId = patch.selectedPrizeId ?? s.selectedPrizeId
      if (!prizes.some((p) => p.id === selectedPrizeId)) selectedPrizeId = prizes[0].id
      // 存檔的本輪人數是配著存檔的獎項算的；那個獎項已經不存在（上面退回第一個）時不適用
      const savedBatch = (patch.selectedPrizeId ?? s.selectedPrizeId) === selectedPrizeId ? patch.batch : undefined

      return {
        copy: patch.copy ? { ...s.copy, ...patch.copy } : s.copy,
        people,
        prizes,
        records,
        voided,
        audio: patch.audio ? { ...s.audio, ...patch.audio } : s.audio,
        background: patch.background ? { ...s.background, ...patch.background } : s.background,
        draw,
        selectedPrizeId,
        flow,
        roster: patch.roster ? mergeRoster(s.roster, patch.roster) : s.roster,
        /*
          「本輪抽取」以存檔的數字為準：別台切換獎項、改「每輪抽幾位」或作廢後只重抽幾位時，
          它算好的人數會一起存檔、一起同步過來。自己重算會讓本機的數字和存檔不一致
          （例如重抽 1 位，大螢幕卻顯示整輪的人數），下次同步又被蓋回去。
          資料沒有附人數時：選中獎項變了就依新獎項計算，否則大螢幕還停在舊獎項的人數上；
          獎項沒變則保持原值，別覆蓋使用者手動調過的數字。
        */
        batch:
          savedBatch !== undefined
            ? clampBatch(savedBatch, draw)
            : selectedPrizeId !== s.selectedPrizeId
              ? autoBatchFor({ prizes, records, people, draw, flow }, selectedPrizeId)
              : clampBatch(s.batch, draw),
      }
    }),

  quickImport: (plan) => {
    const s = get()
    if (s.records.length || s.voided.length) {
      return { ok: false, reason: '已經有中獎記錄（或作廢的記錄），不能匯入。請先到「中獎記錄」匯出名單，再清空記錄' }
    }
    const prizes = plan.prizes?.length ? normalizePrizes(plan.prizes) : null
    const people = plan.people?.length ? plan.people : null
    if (!prizes && !people) return { ok: false, reason: '檔案裡沒有可以匯入的獎項或名單' }

    const roster = !people ? s.roster : plan.roster ? mergeRoster(s.roster, plan.roster) : adoptZones(s.roster, people)
    const drawSteps = prizes ? importedDrawSteps(prizes, plan.draws) : []
    const flow = prizes
      ? normalizeFlow({ ...s.flow, ...FLOW_NOT_STARTED, steps: [...s.flow.steps.filter((step) => !isDrawStep(step)), ...drawSteps] }, prizes)
      : s.flow
    const draw = importedDraw(s.draw, plan)
    const next = { prizes: prizes ?? s.prizes, people: people ?? s.people, flow, draw }
    // 選中流程裡第一個一般抽獎的獎項（通常是最小的獎）：從控制台或手機按開始時，抽的是選中的獎項
    const firstLottery = drawSteps.find((step) => step.kind === 'lottery')?.prizeId
    const selectedPrizeId = prizes ? (firstLottery ?? prizes[prizes.length - 1].id) : s.selectedPrizeId
    const batch = prizes ? autoBatchFor({ ...s, ...next }, selectedPrizeId) : followBatch(s, { ...s, ...next })
    set({ ...next, roster, selectedPrizeId, batch })
    return { ok: true }
  },

  importBackup: (data) => {
    const backup: Partial<LotteryData> = data && typeof data === 'object' ? data : {}
    // 備份裡沒有的中獎記錄、作廢清單都當成空的：匯入是整份取代，不能留著目前活動的
    // 沒有流程的舊備份：照備份裡的獎項重新排，不沿用目前活動的流程
    // 備份當時停在哪一步不沿用：接力場次與投影畫面都不在備份裡，接著那一步會卡住或跳過它；改由抽獎進度接續
    get().applyRemote({
      ...backup,
      flow: { ...(backup.flow ?? DEFAULT_FLOW), ...FLOW_NOT_STARTED },
      roster: backup.roster ?? { ...DEFAULT_ROSTER },
      records: Array.isArray(backup.records) ? backup.records : [],
      voided: Array.isArray(backup.voided) ? backup.voided : [],
    })
  },

  exportData: () => {
    const s = get()
    return {
      copy: s.copy,
      people: s.people,
      prizes: s.prizes,
      records: s.records,
      voided: s.voided,
      audio: s.audio,
      background: s.background,
      draw: s.draw,
      selectedPrizeId: s.selectedPrizeId,
      batch: s.batch,
      flow: s.flow,
      roster: s.roster,
    }
  },
}))

/**
 * 快速匯入的抽獎環節。計畫裡沒寫到的獎項（或沒有計畫）各補一個一般抽獎環節：
 * 獎項清單由大獎排到小獎，現場通常由小獎抽到大獎，所以倒著排（和第一次啟動時的排法一樣）。
 */
function importedDrawSteps(prizes: readonly Prize[], draws: readonly DrawPlan[] | null | undefined): FlowStep[] {
  const known = new Set(prizes.map((p) => p.id))
  const placed = new Set<string>()
  const take = (id: unknown): id is string => typeof id === 'string' && known.has(id) && !placed.has(id) && !!placed.add(id)
  const steps: FlowStep[] = []
  for (const draw of Array.isArray(draws) ? draws : []) {
    if (draw?.kind === 'lottery' && take(draw.prizeId)) {
      const batch = Math.floor(Number(draw.batch) || 0)
      const prize = prizes.find((p) => p.id === draw.prizeId)
      // 每種獎品分開抽只對多種獎品的獎項有意義，而且這時不看每輪抽幾位
      const how = draw.eachGift === true && prize && isMultiGift(prize) ? { eachGift: true } : batch > 0 ? { batch: Math.min(batch, BATCH_LIMIT) } : {}
      steps.push({ ...prizeStep(draw.prizeId), ...how })
    } else if (draw?.kind === 'relay' && Array.isArray(draw.prizeIds)) {
      const prizeIds = draw.prizeIds.filter(take)
      if (!prizeIds.length) continue
      const relay = normalizeRelayConfig({ order: draw.order, zone: draw.zone || null, prizeIds }, prizes)
      const title = typeof draw.title === 'string' ? draw.title.slice(0, 40) : ''
      steps.push({ ...prizeStep(prizeIds[0], `relay-${prizeIds[0]}`), kind: 'relay', title, prizeId: null, relay })
    }
  }
  const rest = prizes.filter((p) => !placed.has(p.id)).reverse().map((p) => prizeStep(p.id))
  return [...rest, ...steps]
}

/** 快速匯入之後的抽獎規則：檔案有寫的照檔案；「每輪人數上限」只會調高，不會調低 */
function importedDraw(draw: DrawSettings, plan: QuickImportData): DrawSettings {
  const wins = Math.floor(Number(plan.settings?.maxWinsPerPerson))
  const sort = plan.settings?.winnerSort
  const needed = Math.min(BATCH_LIMIT, Math.floor(Number(plan.prizes?.length ? plan.batchMax : 0)) || 0)
  return {
    ...draw,
    ...(wins >= 1 && wins <= MAX_WINS_LIMIT ? { maxWinsPerPerson: wins } : {}),
    ...(sort && WINNER_SORTS.includes(sort) ? { winnerSort: sort } : {}),
    batchMax: Math.max(draw.batchMax, needed),
  }
}

/**
 * 選中的獎項被刪掉、換成另一個時，本輪人數要照新的獎項重算並一起存檔：
 * 其他裝置同步時是照存檔的數字，不會自己再算。
 */
function batchAfterSwitch(s: LotteryData, next: Pick<LotteryData, 'prizes' | 'flow'>, selectedPrizeId: string): { batch?: number } {
  return selectedPrizeId === s.selectedPrizeId ? {} : { batch: autoBatchFor({ ...s, ...next }, selectedPrizeId) }
}

function dedupeAppend(base: readonly Person[], extra: readonly Person[]): Person[] {
  const taken = new Set(base.map((p) => p.id))
  const out = [...base]
  for (const p of extra) {
    if (taken.has(p.id)) continue
    taken.add(p.id)
    out.push(p)
  }
  return out
}
