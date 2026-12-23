import { create } from 'zustand'
import type { Phase, SfxKey, Winner } from './types'
import { CLIENT_ID, useStore, drawPool, prizeLimit } from './useStore'
import { playSfx } from '../lib/audio'
import { toastError } from '../components/Toast'
import { uid } from '../lib/random'
import { eligiblePeople } from '../lib/zones'
import { nextGifts, winnerOf } from '../lib/gifts'
import { isBoostEligiblePrize, isUniqueDeptPrize, sampleWithDeptCoverage } from '../lib/draw'
import { createLiveTransport, type LiveTransport } from './liveTransport'

/* ------------------------------------------------------------------ */
/* 訊息協議                                                            */
/* ------------------------------------------------------------------ */

export type Role = 'stage' | 'admin' | 'remote'

export type CmdKind =
  | { kind: 'fullscreen' }
  | { kind: 'sfx'; sfx: SfxKey }
  | { kind: 'bgm'; action: 'play' | 'pause' | 'toggle' }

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
  /** round 有值時，這次重設只針對還停在那一輪的裝置（見 handleRoundRejected） */
  | { t: 'phase'; from: string; intent: PhaseIntent; snapshot: LiveSnapshot; round?: string }
  | { t: 'stopRequest'; from: string; seq: number }
  | { t: 'cmd'; from: string; seq: number; cmd: CmdKind }
  | { t: 'dataInvalidate'; from: string; rev?: number }

export type LiveSnapshot = {
  phase: Phase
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
/** 發現對方手上的狀態比較舊時，最快多久補報一次自己的狀態 */
const CORRECTION_GAP = 1000
const PHASES: readonly string[] = ['idle', 'rolling', 'done'] satisfies Phase[]

/** 即時訊息來自網路上的其他裝置，內容不完整就不採用（少了 winners 會讓大螢幕整頁壞掉） */
const isSnapshot = (value: unknown): value is LiveSnapshot => {
  if (!value || typeof value !== 'object') return false
  const s = value as Record<string, unknown>
  return (
    PHASES.includes(s.phase as string) &&
    Array.isArray(s.winners) &&
    Number.isFinite(s.clock) &&
    typeof s.by === 'string' &&
    typeof s.ownerId === 'string' &&
    typeof s.roundId === 'string'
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

  init: (role: Role) => () => void
  startDraw: () => void
  stopDraw: () => void
  resetLive: () => void
  sendCmd: (cmd: CmdKind) => void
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
  const publish = (patch: Partial<LiveSnapshot>, intent: PhaseIntent = 'commit', round?: string) => {
    clock += 1
    const snapshot = { ...get().snapshot, ...patch, clock, by: CLIENT_ID }
    set({ snapshot })
    transport?.post({ t: 'phase', from: CLIENT_ID, intent, snapshot, ...(round ? { round } : {}) })
  }

  /**
   * 把手裡這份狀態報給對方（回應 hello / syncRequest）。
   *
   * **不推進時鐘、也不改 `by`** —— 報平安不是產生新狀態。
   * 早先這裡用了 `nextSeq()`，等於把舊狀態包裝成「最新」推給別人，
   * 正是它讓空閒視窗得以打斷進行中的抽獎。
   */
  const replySnapshot = () => {
    transport?.post({ t: 'phase', from: CLIENT_ID, intent: 'reply', snapshot: get().snapshot })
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

  /**
   * 這一輪的得主沒有通過電腦端的檢查（手機用了過期的名單或名額），記錄沒有寫入：
   * 畫面不能停在一批不算數的得主上，回到待機重抽。
   */
  const handleRoundRejected = (event: Event) => {
    const rounds = (event as CustomEvent<string[]>).detail ?? []
    if (!rounds.length) return
    toastError('名單或名額剛有變動，這一輪沒有採用，請再抽一次')
    const snap = get().snapshot
    if (snap.phase !== 'done' || !rounds.includes(snap.roundId)) return
    // 只叫還停在這一輪的裝置回到待機。這台可能離線了一陣子才得知被退回，
    // 大螢幕說不定已經在抽下一輪，不能連那一輪一起取消。
    publish({ phase: 'idle', winners: [], ownerId: '', roundId: '', roundIndex: 0 }, 'reset', snap.roundId)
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
    if (snap.phase !== 'rolling') return

    const data = useStore.getState()
    // 只抽開始滾動時選定的那個獎項。找不到（滾動中被刪除，或這台的獎項清單較舊）就取消這一輪；
    // 絕不能退而求其次去抽清單裡的第一個獎項——那通常是特等獎。
    const prize = data.prizes.find((p) => p.id === snap.prizeId)
    if (!prize) {
      publish({ phase: 'idle', winners: [] })
      toastError('找不到這一輪要抽的獎項，已取消，請重新選擇獎項再抽')
      return
    }

    const remaining = Math.max(0, prizeLimit(prize) - data.records.filter((r) => r.prizeId === prize.id).length)
    const pool = drawPool(data, prize)
    const n = Math.max(0, Math.min(snap.batch, remaining, pool.length))
    if (n <= 0) {
      publish({ phase: 'idle', winners: [] })
      return
    }

    // 部門保底（<5人小部門合併為1組）+ 一至四等獎自適應反比提權 + 二至四等獎同獎項不重複部門（特等獎純隨機）
    const isBoostPrize = isBoostEligiblePrize(data.prizes, prize.id)
    const uniqueDept = isUniqueDeptPrize(data.prizes, prize.id)
    const people = sampleWithDeptCoverage(pool, n, data.draw.deptCoverage !== false, {
      allPeople: eligiblePeople(data.people, prize),
      records: data.records,
      isBoostPrize,
      uniqueDept,
      prizeId: prize.id,
    })
    const roundId = snap.drawId || uid()
    const time = new Date().toISOString()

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
    }
  }

  const handleMessage = (msg: LiveMsg) => {
    if (!msg || typeof msg !== 'object') return
    if ('from' in msg && msg.from === CLIENT_ID) return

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
        // 針對某一輪的重設：這台不是停在那一輪就不關它的事
        if (msg.intent === 'reset' && msg.round && prev.roundId !== msg.round) return
        if (!accepts(msg.snapshot, msg.intent)) {
          if (msg.intent === 'reply' && isNewer(prev, msg.snapshot)) correctPeer()
          return
        }
        set({ snapshot: msg.snapshot })
        if (
          get().role === 'stage' &&
          msg.intent === 'commit' &&
          msg.snapshot.phase === 'done' &&
          msg.snapshot.roundId &&
          msg.snapshot.roundId !== prev.roundId
        ) {
          const { audio, draw } = useStore.getState()
          if (draw.soundOnDraw && audio.sfxEnabled) playSfx(audio.winSfx, audio.sfxVolume)
        }
        if (msg.snapshot.phase !== 'rolling') clearFallback()
        if (msg.snapshot.phase !== 'rolling') clearAutoStop()
        break
      }

      case 'stopRequest':
        // 只有 owner 有權收尾
        if (get().snapshot.ownerId === CLIENT_ID && get().snapshot.phase === 'rolling') finishDraw()
        break

      case 'cmd':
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

    init: (role) => {
      if (liveUnsub) return () => {}
      transport = createLiveTransport<LiveMsg>(CHANNEL, CLIENT_ID)
      set({ role })

      liveUnsub = transport.onMessage(handleMessage)
      transport.post({ t: 'hello', from: CLIENT_ID, role })
      transport.post({ t: 'syncRequest', from: CLIENT_ID })

      heartbeat = setInterval(() => transport?.post({ t: 'hello', from: CLIENT_ID, role }), 3000)
      peerSweep = setInterval(flushPeers, 3000)

      const onUnload = () => transport?.post({ t: 'bye', from: CLIENT_ID, role })
      window.addEventListener('beforeunload', onUnload)
      window.addEventListener('lucky-night:round-conflict', handleRoundConflict)
      window.addEventListener('lucky-night:round-rejected', handleRoundRejected)
      set({ ready: true })

      return () => {
        onUnload()
        window.removeEventListener('beforeunload', onUnload)
        window.removeEventListener('lucky-night:round-conflict', handleRoundConflict)
        window.removeEventListener('lucky-night:round-rejected', handleRoundRejected)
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
        set({ ready: false, peers: [], role: null, snapshot: emptySnapshot() })
      }
    },

    startDraw: () => {
      const snap = get().snapshot
      if (snap.phase === 'rolling') return

      const data = useStore.getState()
      const prize = data.prizes.find((p) => p.id === data.selectedPrizeId) ?? data.prizes[0]
      if (!prize) return

      const remaining = Math.max(0, prizeLimit(prize) - data.records.filter((r) => r.prizeId === prize.id).length)
      const n = Math.min(data.batch, remaining, drawPool(data, prize).length)
      if (n <= 0) return

      // 由發起方作為 owner 執行開獎，避免多端重複落庫
      publish({ phase: 'rolling', ownerId: CLIENT_ID, prizeId: prize.id, batch: n, winners: [], roundIndex: 0, drawId: uid() })
      clearAutoStop()
      if (data.draw.autoStopSeconds > 0) {
        autoStopTimer = setTimeout(() => {
          autoStopTimer = null
          if (get().snapshot.phase === 'rolling' && get().snapshot.ownerId === CLIENT_ID) finishDraw()
        }, Math.max(1, data.draw.autoStopSeconds) * 1000)
      }
    },

    stopDraw: () => {
      const snap = get().snapshot
      if (snap.phase !== 'rolling') return
      if (snap.ownerId === CLIENT_ID) {
        finishDraw()
        return
      }
      // 不是自己發起的滾動：請 owner 收尾，超時則自己接管
      transport?.post({ t: 'stopRequest', from: CLIENT_ID, seq: nextSeq() })
      clearFallback()
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null
        if (get().snapshot.phase === 'rolling') finishDraw()
      }, 1200)
    },

    resetLive: () => {
      clearFallback()
      clearAutoStop()
      publish({ phase: 'idle', winners: [], ownerId: '', roundId: '', roundIndex: 0 }, 'reset')
    },

    sendCmd: (cmd) => {
      set({ lastCmd: cmd })
      transport?.post({ t: 'cmd', from: CLIENT_ID, seq: nextSeq(), cmd })
      if (get().role === 'stage') applyRemoteCmd(cmd)
    },

    setBgmPlaying: (v) => set({ bgmPlaying: v }),
  }
})

/* ------------------------------------------------------------------ */
/* 說明：資料（名單/獎項/記錄/設定）的跨視窗與跨機器同步               */
/* 由 src/lib/persist.ts 統一負責，這裡只管「抽獎會話」這一層即時狀態。   */
/* ------------------------------------------------------------------ */
