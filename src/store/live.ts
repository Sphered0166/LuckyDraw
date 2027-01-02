import { create } from 'zustand'
import type { Phase, SfxKey, Winner } from './types'
import { CLIENT_ID, useStore, deptCoverageOn, drawableCount, drawPool } from './useStore'
import { playSfx } from '../lib/audio'
import { toastError } from '../components/Toast'
import { isHostClient } from '../lib/api'
import { uid } from '../lib/random'
import { eligiblePeople } from '../lib/zones'
import { nextGifts, winnerOf } from '../lib/gifts'
import { isBoostEligiblePrize, isUniqueDeptPrize, sampleWithDeptCoverage } from '../lib/draw'
import { createLiveTransport, type LiveTransport } from './liveTransport'

/* ------------------------------------------------------------------ */
/* 訊息協議                                                            */
/* ------------------------------------------------------------------ */

export type Role = 'stage' | 'admin' | 'remote'

/** 大螢幕全螢幕得主名單的分頁狀態：第幾頁（從 0 起算）、共幾頁、這一頁是哪些部門 */
export type ShowcaseState = { page: number; pages: number; label: string }

export type CmdKind =
  | { kind: 'fullscreen' }
  | { kind: 'sfx'; sfx: SfxKey }
  | { kind: 'bgm'; action: 'play' | 'pause' | 'toggle' }
  /** 控制台或手機請大螢幕把得主名單翻到上一頁／下一頁 */
  | { kind: 'showcasePage'; delta: -1 | 1 }
  /** 大螢幕回報得主名單現在翻到哪一頁，控制台與手機才知道要不要顯示翻頁鈕 */
  | ({ kind: 'showcaseState' } & ShowcaseState)

/**
 * 這份快照的「來意」，決定接收方有沒有資格拿它覆蓋本地狀態。
 *
 * - `commit` 有人主動改了會話狀態（開始 / 揭曉）→ 按邏輯時鐘判新舊
 * - `reply`  回應 hello / syncRequest 的「報平安」，附帶自己手裡那份狀態
 * - `reset`  明確要求所有人回到待機
 *
 * 為什麼必須區分：空閒視窗每 3 秒就會回應一次 hello。如果 `reply` 被無條件接受，
 * 它手裡那份 **idle** 快照就會把別人正在進行的抽獎踩回待機 ——
 * 這就是「抽獎剛開始就被打斷」的成因。
 */
export type PhaseIntent = 'commit' | 'reply' | 'reset'

export type LiveMsg =
  | { t: 'hello'; from: string; role: Role }
  | { t: 'bye'; from: string; role: Role }
  | { t: 'syncRequest'; from: string }
  | { t: 'phase'; from: string; intent: PhaseIntent; snapshot: LiveSnapshot }
  /** drawId：要停的是哪一次滾動，晚到的要求不會停到下一輪 */
  | { t: 'stopRequest'; from: string; seq: number; drawId?: string }
  | { t: 'cmd'; from: string; seq: number; cmd: CmdKind }
  | { t: 'dataInvalidate'; from: string; rev?: number }

/**
 * 每則訊息附帶的寄件資訊。
 * `_host` 代表寄件的視窗開在執行本程式的電腦上：只有這些視窗可以開獎。
 * 它由伺服器（或同瀏覽器的傳輸層）標記，寄件者自己填的不算，見 liveTransport 與 server/api.js。
 */
type LiveMeta = { _host?: boolean; role?: Role }

export type LiveSnapshot = {
  phase: Phase
  /** 負責開獎的視窗；由手機等遙控裝置發起時留空，改由電腦上的視窗接手 */
  ownerId: string
  prizeId: string
  batch: number
  winners: Winner[]
  /** 本次滾動的識別，開始時就決定；同一次滾動不論由誰收尾，都會得到同一個 roundId */
  drawId?: string
  roundId: string
  roundIndex: number
  /**
   * Lamport 邏輯時鐘。**不要用各視窗獨立遞增的計數器來判斷新舊** ——
   * 頁面重新整理後計數器歸零，對方會把新產生的狀態整批當過期訊息丟掉，
   * 而它自己手裡的舊狀態還會一遍遍廣播回來。
   * 邏輯時鐘在收到訊息時取兩者最大值，所以重新整理過的視窗很快就能追上。
   */
  clock: number
  /** 最後寫入這份快照的視窗，用於在時鐘相同時打破平局 */
  by: string
}

export type Peer = { id: string; role: Role; lastSeen: number }

const CHANNEL = 'lucky-night-live'
const PEER_TTL = 9000
/** 請負責的視窗開獎後等多久沒有結果，就由電腦上的其他視窗接手 */
const TAKEOVER_WAIT = 1200
/** 有好幾個視窗可以接手時，順位每往後一位多等這麼久，免得同時開出好幾組 */
const TAKEOVER_STEP = 600
/** 自動停止：不負責開獎的視窗多等這麼久，平常都由負責的那台先停 */
const AUTO_STOP_GRACE = 500
/** 遙控裝置自己不能開獎：等這麼久電腦都沒有回應，就再問一次並提醒操作的人 */
const HOST_WAIT = 4000
const MAX_ID_LENGTH = 100
/** 時鐘從目前時間（毫秒）起算，遠超過這個範圍的是壞訊息；照收的話之後 +1 會失去精度 */
const MAX_CLOCK = 1e14
/** 電腦上有好幾個視窗時由誰開獎：大螢幕優先，其次控制台 */
const HOST_RANK: Record<Role, number> = { stage: 0, admin: 1, remote: 2 }
/** 發現對方手上的狀態比較舊時，最快多久補報一次自己的狀態 */
const CORRECTION_GAP = 1000
const PHASES: readonly string[] = ['idle', 'rolling', 'done'] satisfies Phase[]
const MAX_SHOWCASE_PAGES = 5000
const MAX_SHOWCASE_LABEL = 120

/** 大螢幕回報的分頁狀態；內容不對或只有一頁就當成沒有分頁 */
function readShowcaseState(cmd: unknown): ShowcaseState | null {
  const c = (cmd ?? {}) as Record<string, unknown>
  const pages = Number(c.pages)
  const page = Number(c.page)
  if (!Number.isInteger(pages) || pages < 2 || pages > MAX_SHOWCASE_PAGES || !Number.isInteger(page) || page < 0 || page >= pages) return null
  return { page, pages, label: typeof c.label === 'string' ? c.label.slice(0, MAX_SHOWCASE_LABEL) : '' }
}

/** 即時訊息來自網路上的其他裝置，內容不完整就不採用（少了 winners 會讓大螢幕整頁壞掉） */
const isSnapshot = (value: unknown): value is LiveSnapshot => {
  if (!value || typeof value !== 'object') return false
  const s = value as Record<string, unknown>
  return (
    PHASES.includes(s.phase as string) &&
    Array.isArray(s.winners) &&
    s.winners.every((winner) => !!winner && typeof winner === 'object') &&
    typeof s.prizeId === 'string' &&
    Number.isFinite(s.batch) &&
    // 畫面會拿它比大小、顯示「第幾輪」：不是數字的值（例如特製的物件）會讓繪製出錯
    Number.isSafeInteger(s.roundIndex) &&
    (s.roundIndex as number) >= 0 &&
    Number.isSafeInteger(s.clock) &&
    (s.clock as number) >= 0 &&
    (s.clock as number) < MAX_CLOCK &&
    typeof s.by === 'string' &&
    typeof s.ownerId === 'string' &&
    typeof s.roundId === 'string' &&
    s.roundId.length <= MAX_ID_LENGTH &&
    // drawId 之後會成為中獎記錄的輪次代號，同一輪只認一份結果就靠它
    (s.drawId === undefined || (typeof s.drawId === 'string' && s.drawId.length > 0 && s.drawId.length <= MAX_ID_LENGTH))
  )
}

/** a 是不是比 b 新：比邏輯時鐘；時鐘相同時用視窗 ID 打破平局，保證各台最終收斂到同一份 */
const isNewer = (a: LiveSnapshot, b: LiveSnapshot) =>
  a.clock !== b.clock ? a.clock > b.clock : a.by !== b.by && a.by > b.by

const emptySnapshot = (): LiveSnapshot => ({
  phase: 'idle',
  ownerId: '',
  prizeId: '',
  batch: 1,
  winners: [],
  roundId: '',
  roundIndex: 0,
  clock: 0,
  by: '',
})

/* ------------------------------------------------------------------ */
/* Live Store                                                          */
/* ------------------------------------------------------------------ */

type LiveStore = {
  role: Role | null
  ready: boolean
  peers: Peer[]
  snapshot: LiveSnapshot
  /** 大螢幕回傳的背景音樂播放狀態 */
  bgmPlaying: boolean
  /** 最後一次傳送/收到的指令，用於管理端回顯 */
  lastCmd: CmdKind | null
  /** 大螢幕的得主名單正分成好幾頁時的狀態；沒有分頁時是 null */
  showcase: ShowcaseState | null

  init: (role: Role) => () => void
  startDraw: () => void
  stopDraw: () => void
  resetLive: () => void
  sendCmd: (cmd: CmdKind) => void
  /** 大螢幕呼叫：把得主名單的分頁狀態告訴其他視窗（null 代表沒有分頁） */
  reportShowcase: (state: ShowcaseState | null) => void
  setBgmPlaying: (v: boolean) => void
}

export const useLive = create<LiveStore>((set, get) => {
  let transport: LiveTransport<LiveMsg> | null = null
  let liveUnsub: (() => void) | null = null
  let heartbeat: ReturnType<typeof setInterval> | null = null
  let peerSweep: ReturnType<typeof setInterval> | null = null
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null
  let autoStopTimer: ReturnType<typeof setTimeout> | null = null
  /** stopRequest / cmd 的計數，這兩類訊息不需要按新舊過濾 */
  let seq = 0
  /**
   * Lamport 邏輯時鐘，跨視窗可比（見 LiveSnapshot.clock 的說明）。
   * 從目前時間起算而不是 0：剛重新整理、還沒有人回應的視窗一開始抽獎，
   * 時鐘就已經比其他裝置手上的舊狀態大，不會被久未同步的裝置蓋掉。
   */
  let clock = Date.now()
  let lastCorrection = 0
  const peerMap = new Map<string, Peer>()
  /** 電腦上的其他視窗（可以開獎的）；從收到的每則訊息得知，不必等對方的心跳 */
  const hosts = new Map<string, { role?: Role; lastSeen: number }>()

  const send = (msg: LiveMsg) => transport?.post({ ...msg, role: get().role })

  const nextSeq = () => ++seq

  const clearFallback = () => {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer)
      fallbackTimer = null
    }
  }

  const clearAutoStop = () => {
    if (autoStopTimer) {
      clearTimeout(autoStopTimer)
      autoStopTimer = null
    }
  }

  /** 廣播一份新的即時狀態。本地時鐘 +1，所以新狀態一定比收到的舊狀態「新」。 */
  const publish = (patch: Partial<LiveSnapshot>, intent: PhaseIntent = 'commit') => {
    clock += 1
    const snapshot = { ...get().snapshot, ...patch, clock, by: CLIENT_ID }
    set({ snapshot })
    send({ t: 'phase', from: CLIENT_ID, intent, snapshot })
  }

  /**
   * 把手裡這份狀態報給對方（回應 hello / syncRequest）。
   *
   * **不推進時鐘、也不改 `by`** —— 報平安不是產生新狀態。
   * 早先這裡用了 `nextSeq()`，等於把舊狀態包裝成「最新」推給別人，
   * 正是它讓空閒視窗得以打斷進行中的抽獎。
   */
  const replySnapshot = () => {
    send({ t: 'phase', from: CLIENT_ID, intent: 'reply', snapshot: get().snapshot })
  }

  /**
   * 對方報來的狀態比自己的舊：把自己這份補給它。
   * 例行心跳只由大螢幕等少數裝置回報，它們自己漏接時，就靠收到的人這樣補回去。
   */
  const correctPeer = () => {
    const now = Date.now()
    if (now - lastCorrection < CORRECTION_GAP) return
    lastCorrection = now
    replySnapshot()
  }

  /** 負責回應例行心跳的裝置：大螢幕、本輪發起者；沒有大螢幕時由管理端代勞 */
  const shouldAnswerHeartbeat = () => {
    const role = get().role
    if (role === 'stage' || get().snapshot.ownerId === CLIENT_ID) return true
    return role === 'admin' && ![...peerMap.values()].some((p) => p.role === 'stage')
  }

  /** 同一輪已由別台裝置先開出結果：改顯示正式寫入的得主 */
  const handleRoundConflict = (event: Event) => {
    const rounds = (event as CustomEvent<string[]>).detail ?? []
    const snap = get().snapshot
    if (snap.phase !== 'done' || !rounds.includes(snap.roundId)) return
    const winners = useStore.getState().records.filter((r) => r.round === snap.roundId).map(winnerOf)
    if (winners.length) publish({ winners })
  }

  /** 電腦上的其他視窗裡，有幾個排在這台前面（大螢幕優先；同一種視窗取代號較小的） */
  const hostsAhead = (exceptId = '') => {
    const role = get().role
    const mine = role ? HOST_RANK[role] : HOST_RANK.remote
    return [...hosts].filter(([id, host]) => {
      if (id === exceptId) return false
      const theirs = host.role ? HOST_RANK[host.role] : HOST_RANK.remote
      return theirs < mine || (theirs === mine && id < CLIENT_ID)
    }).length
  }

  /**
   * 這一輪該由這台開獎嗎：自己發起的；或發起的是遙控裝置（它不能開獎）而這台是電腦上排第一的視窗。
   * 只有電腦上的視窗會開獎——伺服器也不收其他裝置寫入的中獎記錄。
   */
  const shouldFinish = (snap: LiveSnapshot) => {
    if (!isHostClient()) return false
    if (snap.ownerId === CLIENT_ID) return true
    return !hosts.has(snap.ownerId) && hostsAhead() === 0
  }

  /**
   * 已經請負責的視窗開獎，等結果。
   * 電腦上的視窗等不到就依順位接手；遙控裝置不能開獎，也無從得知電腦是不是已經開了，
   * 所以它不替這一輪下結論（不取消、不改畫面），只再問一次並提醒操作的人。
   */
  const awaitResult = (drawId: string | undefined) => {
    clearFallback()
    const wait = isHostClient() ? TAKEOVER_WAIT + hostsAhead(get().snapshot.ownerId) * TAKEOVER_STEP : HOST_WAIT
    fallbackTimer = setTimeout(() => {
      fallbackTimer = null
      const snap = get().snapshot
      if (snap.phase !== 'rolling' || snap.drawId !== drawId) return
      if (isHostClient()) {
        finishDraw()
        return
      }
      send({ t: 'stopRequest', from: CLIENT_ID, seq: nextSeq(), drawId })
      send({ t: 'syncRequest', from: CLIENT_ID })
      toastError('電腦還沒有回應。請確認電腦上的大螢幕或抽獎控制台開著，再按一次停止')
    }, wait)
  }

  /**
   * 設定了「自動停止」時開始計時；時間到由負責的視窗開獎。
   * 電腦上的每個視窗都計時：發起的視窗可能在滾動中被關掉，只靠它計時就永遠不會停。
   */
  const armAutoStop = (drawId: string | undefined) => {
    clearAutoStop()
    const seconds = useStore.getState().draw.autoStopSeconds
    if (!(seconds > 0)) return
    autoStopTimer = setTimeout(() => {
      autoStopTimer = null
      const snap = get().snapshot
      if (snap.phase === 'rolling' && snap.drawId === drawId) get().stopDraw()
    }, Math.max(1, seconds) * 1000 + (shouldFinish(get().snapshot) ? 0 : AUTO_STOP_GRACE))
  }

  /**
   * 電腦上的視窗收到遙控裝置報來的狀態時，不照單全收（對方可能只是拿到配對碼的人）：
   *   - 待機：可以（等於按了重設）；
   *   - 滾動：只能用來開始新的一輪——不能改寫這台正在滾動的那一輪，也不能沿用已經開出的輪次代號；
   *   - 揭曉：得主與第幾輪只認這台記錄裡那一輪的內容，記錄裡沒有就不採用。
   * 回傳可以採用的快照，或 null。
   */
  const vetRemoteSnapshot = (incoming: LiveSnapshot, mine: LiveSnapshot): LiveSnapshot | null => {
    if (incoming.phase === 'idle') return incoming
    const { records } = useStore.getState()
    if (incoming.phase === 'rolling') {
      const reused = records.some((r) => r.round === incoming.drawId)
      return mine.phase === 'rolling' || !incoming.drawId || reused ? null : incoming
    }
    const winners = records.filter((r) => r.round === incoming.roundId).map(winnerOf)
    if (!winners.length) return null
    const roundIndex = [...new Set(records.map((r) => r.round))].indexOf(incoming.roundId) + 1
    return { ...incoming, winners, roundIndex }
  }

  /** 這份遠端快照有沒有資格覆蓋本地狀態 */
  const accepts = (incoming: LiveSnapshot, intent: PhaseIntent) => {
    const mine = get().snapshot
    // 明確要求重設：無條件接受（使用者點了重設就該重設）
    if (intent === 'reset') return true
    /*
      報平安（reply）不能打斷這台正在滾動的抽獎，除非講的就是同一次滾動（別台已代為揭曉或重設）。
      滾動是有人剛按下開始的結果；別台手上的狀態再「新」，也可能只是兩邊還沒同步過。
    */
    if (intent === 'reply' && mine.phase === 'rolling' && incoming.drawId !== mine.drawId) return false
    /*
      其餘一律比新舊。報平安不推進時鐘，帶的就是對方那份狀態產生時的時鐘，等於「晚到的那一次變更」，
      所以和主動變更用同一把尺：
        - 閒置視窗手上的舊狀態時鐘較小，蓋不掉別人進行中的抽獎；
        - 漏接「回到待機」的裝置手上的舊畫面時鐘也較小，蓋不掉已經待機的大螢幕
          （早先只看「本地是不是閒著」，大螢幕會被拉回上一輪的得主）；
        - 反過來，漏接的那台會從別人的報平安補上最新狀態。
    */
    return isNewer(incoming, mine)
  }

  const flushPeers = () => {
    const now = Date.now()
    let dirty = false
    peerMap.forEach((peer, id) => {
      if (now - peer.lastSeen > PEER_TTL) {
        peerMap.delete(id)
        dirty = true
      }
    })
    if (dirty) set({ peers: [...peerMap.values()] })
    hosts.forEach((host, id) => {
      if (now - host.lastSeen > PEER_TTL) hosts.delete(id)
    })
  }

  const touchPeer = (id: string, role: Role) => {
    peerMap.set(id, { id, role, lastSeen: Date.now() })
    set({ peers: [...peerMap.values()] })
  }

  /** 真正執行開獎：抽人 → 落庫 → 廣播結果 */
  const finishDraw = () => {
    clearFallback()
    clearAutoStop()
    const snap = get().snapshot
    if (snap.phase !== 'rolling' || !isHostClient()) return

    const data = useStore.getState()
    // 只抽開始滾動時選定的那個獎項。找不到（滾動中被刪除，或這台的獎項清單較舊）就取消這一輪；
    // 絕不能退而求其次去抽清單裡的第一個獎項——那通常是特等獎。
    const prize = data.prizes.find((p) => p.id === snap.prizeId)
    if (!prize) {
      publish({ phase: 'idle', winners: [] })
      toastError('找不到這一輪要抽的獎項，已取消，請重新選擇獎項再抽')
      return
    }

    const pool = drawPool(data, prize)
    // 人數可能是遙控裝置報來的：不超過這台電腦上設定的每輪上限
    const batchMax = Math.max(1, Math.floor(data.draw.batchMax) || 1)
    const n = Math.max(0, Math.min(Math.floor(snap.batch), batchMax, drawableCount(data, prize.id)))
    if (n <= 0) {
      publish({ phase: 'idle', winners: [] })
      return
    }

    // 部門保底（<5人小部門合併為1組）+ 一至四等獎自適應反比提權 + 二至四等獎同獎項不重複部門（特等獎純隨機）
    const isBoostPrize = isBoostEligiblePrize(data.prizes, prize.id)
    const uniqueDept = isUniqueDeptPrize(data.prizes, prize.id)
    const people = sampleWithDeptCoverage(pool, n, deptCoverageOn(data), {
      allPeople: eligiblePeople(data.people, prize),
      records: data.records,
      isBoostPrize,
      uniqueDept,
      prizeId: prize.id,
    })
    const roundId = snap.drawId || uid()
    const time = new Date().toISOString()
    // 這一輪已經有結果了（別的視窗先開出、而這台沒收到通知）：顯示那份結果，不再抽一次
    const drawn = data.records.filter((r) => r.round === roundId)
    if (drawn.length) {
      const roundIndex = new Set(data.records.map((r) => r.round)).size
      publish({ phase: 'done', winners: drawn.map(winnerOf), roundId, roundIndex, ownerId: CLIENT_ID })
      return
    }

    // 一般獎項每筆都是 prize.gift；多種獎品則每位得主各對應一份
    const gifts = nextGifts(prize, data.records, people.length)
    const records = people.map((person, i) => ({
      id: uid(),
      person: { ...person },
      prizeId: prize.id,
      prizeName: prize.name,
      ...gifts[i],
      round: roundId,
      time,
    }))
    useStore.getState().pushRecords(records)
    const winners = records.map(winnerOf)

    const roundIndex = new Set(useStore.getState().records.map((r) => r.round)).size

    const { audio, draw } = useStore.getState()
    const role = get().role
    const stageOnline = [...peerMap.values()].some((p) => p.role === 'stage')
    if (draw.soundOnDraw && audio.sfxEnabled && (role === 'stage' || (role === 'admin' && !stageOnline))) {
      playSfx(audio.winSfx, audio.sfxVolume)
    }

    publish({ phase: 'done', winners, roundId, roundIndex, ownerId: CLIENT_ID })
  }

  /** 大螢幕側響應管理端傳送的指令 */
  const applyRemoteCmd = (cmd: CmdKind) => {
    const { audio } = useStore.getState()
    switch (cmd.kind) {
      case 'sfx':
        if (audio.sfxEnabled) playSfx(cmd.sfx, audio.sfxVolume)
        break
      case 'bgm':
        window.dispatchEvent(new CustomEvent('lucky-night:bgm', { detail: cmd.action }))
        break
      case 'fullscreen':
        window.dispatchEvent(new CustomEvent('lucky-night:fullscreen'))
        break
      case 'showcasePage':
        if (cmd.delta === 1 || cmd.delta === -1) window.dispatchEvent(new CustomEvent('lucky-night:showcase-page', { detail: cmd.delta }))
        break
    }
  }

  const handleMessage = (msg: LiveMsg & LiveMeta) => {
    if (!msg || typeof msg !== 'object') return
    if ('from' in msg && msg.from === CLIENT_ID) return
    if (msg._host === true && typeof msg.from === 'string') {
      hosts.set(msg.from, { role: msg.role ?? hosts.get(msg.from)?.role, lastSeen: Date.now() })
    }

    switch (msg.t) {
      case 'hello': {
        const known = peerMap.has(msg.from)
        touchPeer(msg.from, msg.role)
        // 新視窗加入時大家都回報；之後的心跳只由少數裝置回報即可（用來補上漏接的狀態）。
        // 每台都回的話，訊息量會隨裝置數三次方成長。
        if (!known || shouldAnswerHeartbeat()) replySnapshot()
        break
      }

      case 'bye':
        if (msg._host === true) hosts.delete(msg.from)
        peerMap.delete(msg.from)
        set({ peers: [...peerMap.values()] })
        break

      case 'syncRequest':
        replySnapshot()
        break

      case 'phase': {
        if (!isSnapshot(msg.snapshot)) return
        const prev = get().snapshot
        // 對齊邏輯時鐘：不論採不採用，本地此後發出的狀態都要比看過的任何一份新
        clock = Math.max(clock, msg.snapshot.clock)
        const incoming = isHostClient() && msg._host !== true ? vetRemoteSnapshot(msg.snapshot, prev) : msg.snapshot
        if (!incoming) return
        if (!accepts(incoming, msg.intent)) {
          if (msg.intent === 'reply' && isNewer(prev, incoming)) correctPeer()
          return
        }
        set({ snapshot: incoming })
        if (
          get().role === 'stage' &&
          msg.intent === 'commit' &&
          incoming.phase === 'done' &&
          incoming.roundId &&
          incoming.roundId !== prev.roundId
        ) {
          const { audio, draw } = useStore.getState()
          if (draw.soundOnDraw && audio.sfxEnabled) playSfx(audio.winSfx, audio.sfxVolume)
        }
        if (incoming.phase !== 'rolling') {
          clearFallback()
          clearAutoStop()
        } else if (isHostClient() && (prev.phase !== 'rolling' || incoming.drawId !== prev.drawId)) {
          // 發起的遙控裝置可能鎖屏或斷線，發起的視窗可能被關掉：這台也要計時
          armAutoStop(incoming.drawId)
        }
        break
      }

      case 'stopRequest': {
        const snap = get().snapshot
        if (snap.phase !== 'rolling' || !isHostClient() || msg.drawId !== snap.drawId) break
        if (shouldFinish(snap)) finishDraw()
        // 按停止的是遙控裝置，它等不到結果也沒辦法自己接手：負責的視窗沒回應時由這台代勞
        else if (msg._host !== true) awaitResult(snap.drawId)
        break
      }

      case 'cmd':
        if (!msg.cmd || typeof msg.cmd !== 'object') break
        // 分頁狀態只認電腦上的視窗（大螢幕）回報的，也不算一次「指令」
        if (msg.cmd.kind === 'showcaseState') {
          if (msg._host === true) set({ showcase: readShowcaseState(msg.cmd) })
          break
        }
        set({ lastCmd: msg.cmd })
        if (get().role === 'stage') applyRemoteCmd(msg.cmd)
        break

      case 'dataInvalidate':
        window.dispatchEvent(new CustomEvent('lucky-night:data-invalidate'))
        break
    }
  }

  return {
    role: null,
    ready: false,
    peers: [],
    snapshot: emptySnapshot(),
    bgmPlaying: false,
    lastCmd: null,
    showcase: null,

    init: (role) => {
      if (liveUnsub) return () => {}
      transport = createLiveTransport<LiveMsg>(CHANNEL, CLIENT_ID)
      set({ role })

      liveUnsub = transport.onMessage(handleMessage)
      send({ t: 'hello', from: CLIENT_ID, role })
      send({ t: 'syncRequest', from: CLIENT_ID })

      heartbeat = setInterval(() => send({ t: 'hello', from: CLIENT_ID, role }), 3000)
      peerSweep = setInterval(flushPeers, 3000)

      const onUnload = () => send({ t: 'bye', from: CLIENT_ID, role })
      window.addEventListener('beforeunload', onUnload)
      window.addEventListener('lucky-night:round-conflict', handleRoundConflict)
      set({ ready: true })

      return () => {
        onUnload()
        window.removeEventListener('beforeunload', onUnload)
        window.removeEventListener('lucky-night:round-conflict', handleRoundConflict)
        if (heartbeat) clearInterval(heartbeat)
        if (peerSweep) clearInterval(peerSweep)
        clearFallback()
        clearAutoStop()
        heartbeat = null
        peerSweep = null
        liveUnsub?.()
        liveUnsub = null
        transport?.close()
        transport = null
        peerMap.clear()
        hosts.clear()
        set({ ready: false, peers: [], role: null, snapshot: emptySnapshot(), showcase: null })
      }
    },

    startDraw: () => {
      const snap = get().snapshot
      if (snap.phase === 'rolling') return

      const data = useStore.getState()
      const prize = data.prizes.find((p) => p.id === data.selectedPrizeId) ?? data.prizes[0]
      if (!prize) return

      const n = Math.min(data.batch, drawableCount(data, prize.id))
      if (n <= 0) return

      // 由發起方作為 owner 執行開獎，避免多端重複落庫。
      // 遙控裝置不能開獎：owner 留空，由電腦上的視窗接手（見 shouldFinish）
      const drawId = uid()
      publish({ phase: 'rolling', ownerId: isHostClient() ? CLIENT_ID : '', prizeId: prize.id, batch: n, winners: [], roundIndex: 0, drawId })
      // 自動停止由會開獎的那台計時；遙控裝置發起時，電腦上的視窗收到後自己計時
      clearAutoStop()
      if (isHostClient()) armAutoStop(drawId)
    },

    stopDraw: () => {
      const snap = get().snapshot
      if (snap.phase !== 'rolling') return
      if (shouldFinish(snap)) {
        finishDraw()
        return
      }
      // 不該由這台開獎：請負責的視窗收尾
      send({ t: 'stopRequest', from: CLIENT_ID, seq: nextSeq(), drawId: snap.drawId })
      awaitResult(snap.drawId)
    },

    resetLive: () => {
      clearFallback()
      clearAutoStop()
      publish({ phase: 'idle', winners: [], ownerId: '', roundId: '', roundIndex: 0 }, 'reset')
    },

    sendCmd: (cmd) => {
      set({ lastCmd: cmd })
      send({ t: 'cmd', from: CLIENT_ID, seq: nextSeq(), cmd })
      if (get().role === 'stage') applyRemoteCmd(cmd)
    },

    reportShowcase: (state) => {
      const next = state && state.pages > 1 ? state : null
      set({ showcase: next })
      send({ t: 'cmd', from: CLIENT_ID, seq: nextSeq(), cmd: { kind: 'showcaseState', ...(next ?? { page: 0, pages: 0, label: '' }) } })
    },

    setBgmPlaying: (v) => set({ bgmPlaying: v }),
  }
})

/* ------------------------------------------------------------------ */
/* 說明：資料（名單/獎項/記錄/設定）的跨視窗與跨機器同步               */
/* 由 src/lib/persist.ts 統一負責，這裡只管「抽獎會話」這一層即時狀態。   */
/* ------------------------------------------------------------------ */
