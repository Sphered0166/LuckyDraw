import { useEffect } from 'react'
import { create } from 'zustand'
import { fetchRelay, postRelay, setDisplayTarget } from '../lib/api'
import { flushPersistenceNow, useStorage } from '../lib/persist'
import { toastError } from '../components/Toast'
import { askConfirm } from '../components/ConfirmDialog'
import { zoneLabel } from '../lib/zones'
import { effectivePrizeTier } from '../lib/prizeEffect'
import type { FlowStep, Prize, RelayConfig, RelayOrder } from './types'

/**
 * 接力抽獎的畫面狀態。流程與抽籤都在伺服器（server/relay.js），
 * 這裡只負責顯示伺服器回報的進度，以及送出「按了一下」。
 */

export type RelayPerson = { id: string; name: string; dept: string }
export type RelayWin = { person: RelayPerson; prizeId: string; prizeName: string; gift: string }

export type RelayStep = 'person' | 'rolling-person' | 'order' | 'gift' | 'rolling-gift' | 'result' | 'finished'

/** 一場的摘要，包含暫停中與已完成的場次 */
export type RelayOutline = {
  id: string
  /** 對應的流程環節；臨時開始的場次為 null */
  stepId: string | null
  title: string
  step: RelayStep
  /** null 代表不分區 */
  zone: string | null
  done: number
  current: RelayPerson | null
  peopleLeft: number
  giftsLeft: number
}

export type RelaySession = RelayOutline & {
  order: RelayOrder
  prizeIds: string[]
  /** 滾動時輪播的內容：抽人時是人，抽獎品時是獎品 */
  roll: (RelayPerson | { prizeName: string; gift: string })[]
  history: RelayWin[]
  skipped: (RelayPerson & { reason: 'absent' | 'ineligible' })[]
  upcoming: RelayPerson[]
}

/** version 只會變大，用來丟棄較晚送達的舊狀態 */
export type RelayView = { version: number; session: RelaySession | null; sessions: RelayOutline[] }
export type RelayInput = Partial<RelayConfig> & { personId?: string; stepId?: string; id?: string; from?: string; to?: string }
export type RelayAction = 'start' | 'press' | 'skip' | 'recall' | 'end' | 'enter' | 'pause' | 'resume' | 'discard' | 'continue'
export type RelayPlan = { members: number; people: number; gifts: number }

export type { RelayOrder }

export const ORDER_LABELS: Record<RelayOrder, string> = {
  relay: '接力抽下一位',
  list: '照名單順序',
  shuffle: '第一抽隨機排序',
}

/** 這些操作要讓投影畫面回到抽獎大螢幕；enter / pause 由流程控制自己切換 */
const SHOWS_STAGE: RelayAction[] = ['start', 'press', 'skip', 'resume', 'continue']

type RelayStore = {
  view: RelayView
  busy: boolean
  receive: (view: RelayView | null | undefined) => void
  send: (action: RelayAction, input?: RelayInput) => Promise<boolean>
}

export const useRelay = create<RelayStore>((set, get) => ({
  view: { version: -1, session: null, sessions: [] },
  busy: false,

  receive: (view) => {
    if (view && view.version > get().view.version) set({ view })
  },

  send: async (action, input) => {
    if (get().busy) return false
    set({ busy: true })
    try {
      const seen = get().view
      const rolling = seen.session?.step.startsWith('rolling')
      if (!rolling) {
        // 名單、獎項或流程剛改過時，先存好再抽
        const savedAt = useStorage.getState().lastSavedAt
        await flushPersistenceNow()
        // 真的存了檔：伺服器可能跟著重算場次、版本號變了，而推送的通知不一定比存檔的回應早到，直接問一次最新的
        if (useStorage.getState().lastSavedAt !== savedAt) get().receive(await fetchRelay())
      }
      if (!rolling && SHOWS_STAGE.includes(action)) await setDisplayTarget('stage')
      // 存檔之後伺服器可能只是重算了人數，版本號跟著變了：步驟和輪到的人都沒變，就照新的版本號送出。
      // 其他情況照按下時看到的版本送，讓伺服器擋下「畫面已經不一樣了」的操作。
      const now = get().view
      const same = now.session?.id === seen.session?.id && now.session?.step === seen.session?.step && now.session?.current?.id === seen.session?.current?.id
      const res = await postRelay({ action, expect: same ? now.version : seen.version, ...input })
      get().receive(res.view)
      // 別台裝置搶先按下：畫面已更新成最新狀態，不需要當成錯誤
      if (res.error && !(res.stale && action === 'press')) toastError(res.error)
      return !res.error
    } catch (error) {
      toastError(error instanceof Error ? error.message : '接力抽獎操作失敗')
      return false
    } finally {
      set({ busy: false })
    }
  },
}))

export function useRelaySession(): RelaySession | null {
  return useRelay((s) => s.view.session)
}

/** 接收伺服器推送；另外定期詢問一次，補上斷線或手機休眠期間漏掉的變化 */
export function useRelaySync() {
  const mode = useStorage((s) => s.mode)
  useEffect(() => {
    if (mode !== 'json') return
    const { receive } = useRelay.getState()
    const load = () => void fetchRelay().then(receive)
    const pull = () => {
      if (!document.hidden) load()
    }
    const onPush = (event: Event) => receive((event as CustomEvent<RelayView>).detail)
    load() // 在背景分頁開啟時也要先取得目前進度
    const timer = setInterval(pull, 2500)
    window.addEventListener('lucky-night:relay', onPush)
    document.addEventListener('visibilitychange', pull)
    return () => {
      clearInterval(timer)
      window.removeEventListener('lucky-night:relay', onPush)
      document.removeEventListener('visibilitychange', pull)
    }
  }, [mode])
}

/**
 * 分區改名前先問伺服器（場次存在伺服器上，畫面上的清單可能慢一步）：
 * 還沒抽完的場次用到這個分區就不能改，回傳原因；可以改時抽完的場次會一起換成新名稱，回傳 null。
 */
export async function renameRelayZone(from: string, to: string): Promise<string | null> {
  if (useStorage.getState().mode !== 'json') return null
  const res = await postRelay({ action: 'rename-zone', from, to })
  useRelay.getState().receive(res.view)
  return res.error ?? null
}

/** 向伺服器要最新的場次清單；連不到時回傳 null，不能當成「沒有場次」 */
export async function freshRelaySessions(): Promise<RelayOutline[] | null> {
  if (useStorage.getState().mode !== 'json') return []
  const view = await fetchRelay()
  if (!view) return null
  useRelay.getState().receive(view)
  return view.sessions
}

export const isOpenRelay = (s: RelayOutline) => s.step !== 'finished'

/** 抽完或提早結束的場次現在又有得抽（補了獎品、加了人、作廢了記錄）：可以接著抽 */
export const canContinueRelay = (s: RelayOutline) => !isOpenRelay(s) && s.peopleLeft > 0 && s.giftsLeft > 0

/**
 * 匯入備份、恢復初始狀態之後呼叫：場次是照原本的名單與獎項排的，全部清掉，
 * 之後進入環節會照新的資料重新開始。中獎記錄不受影響。
 * 回傳新資料有沒有存進資料檔；沒存進去時場次不會清掉。
 */
export async function resetRelaySessions(): Promise<{ saved: boolean; reason?: string }> {
  if (useStorage.getState().mode !== 'json') return { saved: true }
  await flushPersistenceNow() // 先把新的資料存好，其他裝置收到「場次已清空」時才不會還看著舊資料
  // 新資料沒存進去（服務沒回應、檔案太大、磁碟寫不進去）時，資料檔還是舊的，場次不能清
  const failed = useStorage.getState().error
  if (failed) return { saved: false, reason: failed }
  const res = await postRelay({ action: 'reset' })
  useRelay.getState().receive(res.view)
  if (res.error) toastError(`接力抽獎的進度沒有清掉：${res.error}。請到「接力抽獎」頁逐場清除進度`)
  return { saved: true }
}

/** 場次結束時的說明：還有人也還有獎品，代表是提早結束的 */
export const relayEndText = (s: RelayOutline) => (canContinueRelay(s) ? '本場已結束' : '本場已抽完')

/** 流程與場次清單上的狀態文字 */
export function relayStatus(s: RelayOutline | undefined, active: boolean): string {
  if (!s) return '尚未開始'
  if (!isOpenRelay(s)) return `${canContinueRelay(s) ? '已結束' : '已完成'} · ${s.done} 人`
  return `${active ? '進行中' : '未完成'} · 已抽 ${s.done} 人`
}

/** 流程環節的設定摘要 */
export function relaySummary(config: RelayConfig | undefined, prizes: readonly Prize[]): string {
  if (!config?.prizeIds.length) return '還沒勾選獎項'
  const names = prizes.filter((p) => config.prizeIds.includes(p.id)).map((p) => p.name)
  return [ORDER_LABELS[config.order], config.zone === null ? '不分區' : zoneLabel(config.zone), names.join('、')].join(' · ')
}

/** 臨時加一場時預設放入哪些獎項：不含大獎 */
export function defaultRelayConfig(prizes: readonly Prize[]): RelayConfig {
  const prizeIds = prizes.filter((p) => effectivePrizeTier(p) === 'normal').map((p) => p.id)
  return { order: 'relay', zone: null, prizeIds }
}

const progress = (s: RelayOutline) => {
  const waiting = s.step === 'gift' && s.current ? `目前輪到 ${s.current.name}，還沒抽獎品。` : ''
  if (!s.giftsLeft) return `已抽出 ${s.done} 人，獎品已經全部抽完。`
  return `已抽出 ${s.done} 人，還可上台 ${s.peopleLeft} 人，剩 ${s.giftsLeft} 份獎品。${waiting}`
}

/**
 * 切換到流程的另一個位置（next 為 null 代表一般抽獎大螢幕）之前呼叫。
 * 離開或回到沒抽完的場次都先跳出通知；進度與中獎記錄都會保留。回傳 false 代表不要切換。
 */
export async function relaySwitch(next: FlowStep | null): Promise<boolean> {
  const { receive } = useRelay.getState()
  await flushPersistenceNow()
  const fresh = await fetchRelay(true)
  receive(fresh)
  const { session, sessions } = fresh ?? useRelay.getState().view
  const target = next?.kind === 'relay' ? next : null
  if (session && session.stepId === target?.id) return true
  if (session?.step.startsWith('rolling')) {
    toastError('接力抽獎進行中，請先停止再切換')
    return false
  }

  const leaving = session && isOpenRelay(session) ? session : null
  const back = target && sessions.find((s) => s.stepId === target.id && isOpenRelay(s))
  if (leaving || back) {
    const ok = await askConfirm({
      title: leaving ? `「${leaving.title}」還沒抽完，要離開嗎？` : `「${back!.title}」上次抽到一半`,
      message: [
        leaving && `${progress(leaving)}進度和中獎記錄都會保留，之後可以回來接著抽。`,
        back && `${leaving ? `接下來的「${back.title}」上次也沒抽完：` : ''}${progress(back)}${back.giftsLeft ? '會從這裡接著抽。' : '進入後會直接顯示結果。'}`,
      ].filter(Boolean).join('\n'),
      confirmText: leaving ? '保留進度並切換' : back?.giftsLeft ? '接著抽' : '進入',
    })
    if (!ok) return false
  }
  const { send } = useRelay.getState()
  if (target) return send('enter', { stepId: target.id })
  return session ? send('pause') : true
}

/** 一般抽獎開始前呼叫：有接力抽獎在畫面上時，先確認並收起來 */
export async function relayAllowsDraw(): Promise<boolean> {
  return useRelay.getState().view.session ? relaySwitch(null) : true
}
