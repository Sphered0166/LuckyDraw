import { create } from 'zustand'
import { CLIENT_ID, STORAGE_KEY, drawableCount, useStore } from '../store/useStore'
import type { LotteryData } from '../store/types'
import * as api from './api'
import type { StatePatch } from './api'

/**
 * 持久化與同步
 *
 * 資料來源優先順序：
 *   1. 後端 JSON 檔案（data/people.json 等）—— 有後端時以它為準
 *   2. 瀏覽器 localStorage —— 沒有後端時的離線備援
 *
 * 同步策略：
 *   - 本地變更 → 增量 PATCH（只寫真正改動的 section，避免每抽一次獎重寫整份名單）
 *   - 同機多視窗 → BroadcastChannel 立即通知對方重新整理
 *   - 跨機器 → 輪詢 /api/state 的 rev，變化了才拉全量
 *   - 中獎記錄只送新增的部分，由伺服器合併（見 server/store.js 的 appendRecords）
 *   - 本地有還沒存進去的變更時，先存再拉；存不進去就保留本地並持續重試，不讓外部資料蓋掉
 *   - 讀取途中存過檔、或有更晚發出的讀取先回來，這份回應就不採用（見 pullRemote）
 */

export type StorageMode = 'json' | 'local'

type StorageStatus = {
  mode: StorageMode
  saving: boolean
  lastSavedAt: number
  error: string | null
}

type StorageStore = StorageStatus & { patch: (p: Partial<StorageStatus>) => void }

export const useStorage = create<StorageStore>((set) => ({
  mode: 'local',
  saving: false,
  lastSavedAt: 0,
  error: null,
  patch: (p) => set(p),
}))

/* ------------------------------------------------------------------ */
/* 內部狀態                                                            */
/* ------------------------------------------------------------------ */

/** 上一次已同步到遠端的各欄位引用，用於做 O(1) 的變更比對 */
let refs = snapshotRefs()
let applyingRemote = false
let lastRev = 0
let chain: Promise<void> = Promise.resolve()
/** 已送出、還沒收到回應的存檔數 */
let saving = 0
/** 每送出一次存檔就加一，用來判斷某次讀取的途中有沒有存過檔 */
let saveCount = 0
/** 讀取的發出順序，以及目前採用的是第幾次讀到的資料 */
let pullCount = 0
let appliedPull = 0

const REMOTE_SCOPE_HINT = '這台裝置只有遙控權限，名單、獎項與設定請在執行本程式的電腦上修改'

type Refs = ReturnType<typeof snapshotRefs>

function snapshotRefs() {
  const s = useStore.getState()
  return {
    people: s.people,
    prizes: s.prizes,
    records: s.records,
    voided: s.voided,
    copy: s.copy,
    audio: s.audio,
    background: s.background,
    draw: s.draw,
    selectedPrizeId: s.selectedPrizeId,
    batch: s.batch,
    flow: s.flow,
    roster: s.roster,
  }
}

/** 比對引用差異，拼出需要提交的 patch。沒有任何改動時返回 null */
function buildPatch(cur: Refs): StatePatch | null {
  const patch: StatePatch = {}
  let dirty = false

  if (cur.people !== refs.people) {
    patch.people = cur.people
    dirty = true
  }
  if (cur.prizes !== refs.prizes) {
    patch.prizes = cur.prizes
    dirty = true
  }
  if (cur.records !== refs.records) {
    // 只是在尾端新增（開獎）就只送新增的；清空、匯入備份等才整份取代
    const base = refs.records
    if (cur.records.length > base.length && base.every((r, i) => r === cur.records[i])) {
      patch.appendRecords = cur.records.slice(base.length)
    } else {
      patch.records = cur.records
    }
    dirty = true
  }

  // 作廢在有後端時由伺服器執行；這裡只會在清空記錄、匯入備份與離線模式時送出整份
  if (cur.voided !== refs.voided) {
    patch.voided = cur.voided
    dirty = true
  }

  const settings: Partial<LotteryData> = {}
  let settingsDirty = false
  if (cur.copy !== refs.copy) {
    settings.copy = cur.copy
    settingsDirty = true
  }
  if (cur.audio !== refs.audio) {
    settings.audio = cur.audio
    settingsDirty = true
  }
  if (cur.background !== refs.background) {
    settings.background = cur.background
    settingsDirty = true
  }
  if (cur.draw !== refs.draw) {
    settings.draw = cur.draw
    settingsDirty = true
  }
  if (cur.selectedPrizeId !== refs.selectedPrizeId) {
    settings.selectedPrizeId = cur.selectedPrizeId
    settingsDirty = true
  }
  if (cur.batch !== refs.batch) {
    settings.batch = cur.batch
    settingsDirty = true
  }
  if (cur.flow !== refs.flow) {
    settings.flow = cur.flow
    settingsDirty = true
  }
  if (cur.roster !== refs.roster) {
    settings.roster = cur.roster
    settingsDirty = true
  }
  if (settingsDirty) {
    patch.settings = settings
    dirty = true
  }

  return dirty ? patch : null
}

/** 把外部資料合併進 store，並重新整理引用基線（避免被當成新的本地變更再推一次） */
function applyRemote(remote: Partial<LotteryData>) {
  applyingRemote = true
  useStore.getState().applyRemote(remote)
  refs = snapshotRefs()
  // subscribe 回撥是同步執行的，這裡就能解除；延後解除會漏存這段時間內的本地變更
  applyingRemote = false
}

/* ------------------------------------------------------------------ */
/* 本地 localStorage 讀寫（離線備援）                                    */
/* ------------------------------------------------------------------ */

function readLocal(): Partial<LotteryData> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { state?: Partial<LotteryData> } | Partial<LotteryData>
    // 相容舊版本 zustand persist 的 { state, version } 信封格式
    return ('state' in parsed && parsed.state ? parsed.state : parsed) as Partial<LotteryData>
  } catch {
    return null
  }
}

function writeLocal() {
  try {
    const s = useStore.getState()
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: s.exportData(), version: 1 }))
    useStorage.getState().patch({ lastSavedAt: Date.now(), error: null })
  } catch (err) {
    useStorage.getState().patch({ error: err instanceof Error ? err.message : '本地儲存失敗' })
  }
}

/* ------------------------------------------------------------------ */
/* 對外介面                                                            */
/* ------------------------------------------------------------------ */

/**
 * 開啟頁面時檢查存檔的「本輪抽取」。存檔的數字還抽得出來就照用：
 * 主持人調過的人數、作廢後只重抽幾位，都不能因為別的視窗或手機開了頁面就被改掉。
 * 存檔沒有這個數字，或已經超過現在抽得出來的人數時，才對齊到目前獎項。
 * @returns 有沒有改動
 */
function repairBatch(saved: unknown): boolean {
  const s = useStore.getState()
  const usable = typeof saved === 'number' && saved >= 1 && s.batch <= drawableCount(s, s.selectedPrizeId)
  if (!usable) s.syncBatchToPrize()
  return useStore.getState().batch !== s.batch
}

/**
 * 首頁渲染前呼叫：確定資料來源並把資料裝進 store。
 * 放在 createRoot().render() 之前 await，可以避免先閃一下示範資料再被覆蓋。
 */
export async function hydrate(): Promise<StorageMode> {
  const urlToken = api.extractUrlToken()
  if (urlToken) {
    await api.authenticateRemote(urlToken)
  }

  const health = await api.fetchHealth()
  const hasApi = health?.storage === 'json'

  if (hasApi) {
    if (health?.authorized === false) {
      useStorage.getState().patch({ mode: 'json' })
      return 'json'
    }
    const remote = await api.fetchState()
    if (remote) {
      applyRemote({
        people: remote.people,
        prizes: remote.prizes,
        records: remote.records,
        voided: remote.voided,
        ...(remote.settings ?? {}),
      })
      lastRev = remote.rev ?? 0
      useStorage.getState().patch({ mode: 'json' })
      // 校正過的人數要寫回後端，否則頁面與設定檔案的數字不同，下次記錄同步又會被覆蓋回來。
      if (repairBatch(remote.settings?.batch)) {
        const saved = await api.patchState({ settings: { batch: useStore.getState().batch } })
        if (saved) {
          // 版本多跳了，代表期間別台也存了檔：不推進版本，下次輪詢會補拉
          if (saved.rev === lastRev + 1) lastRev = saved.rev
          refs = snapshotRefs()
        }
      }
      return 'json'
    }
  }

  const local = readLocal()
  if (local) applyRemote(local)
  useStorage.getState().patch({ mode: 'local' })
  if (repairBatch(local?.batch)) {
    writeLocal()
    refs = snapshotRefs()
  }
  return 'local'
}

/** 有還沒寫進後端的本地變更 */
const hasPending = () => activeFlush !== null && buildPatch(snapshotRefs()) !== null

/** 等存檔的回應最多等多久；逾時就放棄這次讀取，由下一次輪詢再試 */
const SAVE_WAIT_MS = 4000

/**
 * 等到沒有存檔在路上。回傳 false 代表等到逾時（例如手機訊號不穩，回應遲遲不來）。
 * 要用迴圈：等候期間排進來的下一次存檔，會比這裡先接著執行。
 */
async function savesSettled(): Promise<boolean> {
  const deadline = Date.now() + SAVE_WAIT_MS
  while (saving) {
    const left = deadline - Date.now()
    if (left <= 0) return false
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, left)
    })
    await Promise.race([chain.catch(() => {}), timeout])
    clearTimeout(timer)
  }
  return true
}

/** 從後端拉資料；since 有值時，版本沒變就不動作 */
async function pullRemote(since?: number): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (hasPending()) {
      await flushPersistenceNow()
      if (hasPending()) return // 存不進去：保留本地內容，等重試
    }
    // 存檔還在路上：等它有結果再讀，否則讀到的可能是存檔前的內容
    if (!(await savesSettled())) return
    const order = ++pullCount
    const savesBefore = saveCount
    const remote = await api.fetchState(since)
    if (!remote || remote.unchanged) return
    /*
      等待回應時本地又有變更，或途中存過檔：重來一次。
      存檔一送出，基線就推到最新，hasPending() 看不出來；但這份回應可能是伺服器在存檔前讀的，
      照收會把剛寫入的內容（例如剛抽出的得主）從這台洗掉，而版本號對得上，之後也不會補回。
    */
    if (hasPending() || saving || savesBefore !== saveCount) continue
    // 更晚發出的讀取已經先回來並採用了，這份比較舊
    if (order < appliedPull) return
    appliedPull = order
    lastRev = remote.rev ?? lastRev
    applyRemote({
      people: remote.people,
      prizes: remote.prizes,
      records: remote.records,
      voided: remote.voided,
      ...(remote.settings ?? {}),
    })
    return
  }
}

/** 從目前資料來源重新拉一次全量（被別的視窗通知時呼叫） */
export async function reloadFromSource(): Promise<void> {
  if (useStorage.getState().mode === 'json') return pullRemote()
  const local = readLocal()
  if (local) applyRemote(local)
}

/* ---------------- 同機多視窗即時通知 ---------------- */

let dataChannel: BroadcastChannel | null = null
let activeFlush: (() => Promise<void>) | null = null

function notifyPeers(rev?: number) {
  dataChannel?.postMessage({ t: 'invalidate', from: CLIENT_ID })
  if (useStorage.getState().mode === 'json') {
    void api.postLiveMessage({ t: 'dataInvalidate', from: CLIENT_ID, rev })
  }
}

/** 立即把尚未防抖寫入磁碟的改動推送到伺服器端，供手機切獎/改人數即時生效 */
export async function flushPersistenceNow(): Promise<void> {
  if (!activeFlush) return
  chain = chain.then(activeFlush)
  await chain
}

/**
 * 掛載持久化：訂閱 store 變更並寫入磁碟/上報，同時開啟跨視窗與跨機器同步。
 * 返回清理函式。
 */
export function startPersistence(): () => void {
  const POLL_MS = 2500
  const RETRY_MS = 2000
  let disposed = false
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null

  if (typeof BroadcastChannel !== 'undefined') {
    dataChannel = new BroadcastChannel('lucky-night-data')
    dataChannel.onmessage = (e: MessageEvent) => {
      const msg = e.data as { t?: string; from?: string } | null
      if (!msg || msg.t !== 'invalidate' || msg.from === CLIENT_ID) return
      void reloadFromSource()
    }
  }

  const onRemoteInvalidate = () => {
    if (!disposed) void reloadFromSource()
  }
  window.addEventListener('lucky-night:data-invalidate', onRemoteInvalidate)

  const flush = async () => {
    if (disposed) return

    const cur = snapshotRefs()
    const patch = buildPatch(cur)
    if (!patch) return

    // 先把基線推到最新，避免提交期間產生的變更丟失
    const before = refs
    refs = cur

    let savedRev: number | undefined
    const expectedRev = lastRev + 1
    if (useStorage.getState().mode === 'json') {
      useStorage.getState().patch({ saving: true })
      saveCount += 1
      saving += 1
      const res = await api.patchState(patch).finally(() => {
        saving -= 1
      })
      if (res) {
        savedRev = res.rev
        const conflicts = res.conflictRounds ?? []
        const rejected = res.rejectedRounds ?? []
        const ignored = res.ignored ?? []
        const missed = res.rev !== expectedRev
        // 漏了別台的版本就不推進：下面這次補拉若失敗，輪詢仍會再補
        if (!missed) lastRev = res.rev
        // 有內容沒被採用時這台和伺服器已經不一致，而版本號可能沒變：
        // 歸零讓輪詢一定會整份重拉，即使下面這次補拉失敗
        if (rejected.length || ignored.length) lastRev = 0
        if (missed || conflicts.length || rejected.length || ignored.length || (res.recordsTotal ?? cur.records.length) !== cur.records.length) {
          // 期間別台也存了檔、別台有這裡沒有的記錄、同一輪已由別台開出，或這次有內容沒被採用：
          // 以伺服器為準（不能在 flush 裡等，會互相卡住）
          setTimeout(() => {
            void reloadFromSource().then(() => {
              if (conflicts.length) window.dispatchEvent(new CustomEvent('lucky-night:round-conflict', { detail: conflicts }))
            })
          }, 0)
        }
        useStorage.getState().patch({ saving: false, lastSavedAt: Date.now(), error: ignored.length ? REMOTE_SCOPE_HINT : null })
      } else {
        useStorage.getState().patch({ saving: false, error: '寫入 JSON 檔案失敗，請檢查本地服務是否在執行' })
        // 退回基線讓這批變更仍算「未儲存」，稍後重試
        refs = Object.fromEntries(
          Object.entries(refs).map(([key, value]) => {
            const k = key as keyof Refs
            return [k, value === cur[k] ? before[k] : value]
          }),
        ) as Refs
        scheduleFlush(RETRY_MS)
        return
      }
    } else {
      writeLocal()
    }

    notifyPeers(savedRev)
  }

  activeFlush = flush

  // 在背景時不輪詢，切回來要立刻補上，免得拿舊資料去改
  const onVisible = () => {
    if (!disposed && !document.hidden) void reloadFromSource()
  }
  document.addEventListener('visibilitychange', onVisible)

  function scheduleFlush(ms: number) {
    if (disposed) return
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      chain = chain.then(flush)
    }, ms)
  }

  const unsubscribe = useStore.subscribe((state, previous) => {
    if (applyingRemote || disposed) return
    // 中獎記錄馬上寫入，其餘做個輕微防抖合併
    scheduleFlush(state.records !== previous.records ? 0 : 400)
  })

  pollTimer = setInterval(() => {
    if (disposed || document.hidden) return
    if (useStorage.getState().mode !== 'json') return
    void pullRemote(lastRev)
  }, POLL_MS)

  return () => {
    disposed = true
    if (activeFlush === flush) activeFlush = null
    if (saveTimer) clearTimeout(saveTimer)
    if (pollTimer) clearInterval(pollTimer)
    window.removeEventListener('lucky-night:data-invalidate', onRemoteInvalidate)
    document.removeEventListener('visibilitychange', onVisible)
    unsubscribe()
    dataChannel?.close()
    dataChannel = null
  }
}
