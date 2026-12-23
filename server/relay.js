/**
 * 接力抽獎：人先出場，再由本人抽獎品；中獎的人與那一份獎品隨即移出，換下一位。
 *
 * 出場順序（order）：
 *   relay    每次都從還沒出場的人之中抽出下一位
 *   list     照名單原本的順序，不抽人
 *   shuffle  第一抽先把整份名單隨機排好，之後照順序出場
 *
 * 與一般抽獎不同，流程與抽籤全部在伺服器進行：各裝置只送出「按了一下」並帶上看到的版本號，
 * 版本不符就不動作，所以兩台裝置同時按、連按兩下都不會多抽。每一步都先存檔，
 * 重新整理或重開程式後會停在原本輪到的那個人。
 *
 * 流程編排裡的每個接力環節各自是一場（stepId），中途離開會收進 saved，回來時接著抽。
 * 臨時從「接力抽獎」頁開始的場次沒有 stepId。
 */

import path from 'node:path'
import { randomInt, randomUUID } from 'node:crypto'
import { DATA_DIR, readAll, readJson, writeJson, writeSections } from './store.js'
import { broadcastRaw } from './sse.js'

const FILE = path.join(DATA_DIR, 'relay.json')
const ORDERS = new Set(['relay', 'list', 'shuffle'])
/** 傳給畫面的清單長度上限，完整內容仍保存在檔案裡 */
const VIEW_LIMIT = 100
const ROLL_NAMES = 40

export class RelayError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

/* ---------------- 資格與名額（規則與 src/lib/zones.ts、useStore.ts 一致） ---------------- */

const zonesOf = (person) => (Array.isArray(person.zones) ? person.zones : [])
const inZone = (person, zone) => (zone === '' ? zonesOf(person).length === 0 : zonesOf(person).includes(zone))
const canTake = (person, prize) => !prize.zones?.length || prize.zones.some((zone) => inZone(person, zone))
const brief = ({ id, name, dept }) => ({ id, name, dept })

/** 選定獎項中還沒抽出的獎品，left 為剩餘份數 */
function giftPool(data, prizeIds) {
  const used = new Map()
  const count = (key) => used.set(key, (used.get(key) ?? 0) + 1)
  for (const r of data.records) {
    count(r.prizeId)
    if (r.giftId) count(`${r.prizeId}/${r.giftId}`)
  }
  return data.prizes
    .filter((prize) => prizeIds.includes(prize.id))
    .flatMap((prize) => {
      if (prize.giftItems?.length) {
        return prize.giftItems.map((item) => ({
          prize,
          gift: item.name,
          giftId: item.id,
          left: item.qty - (used.get(`${prize.id}/${item.id}`) ?? 0),
        }))
      }
      const total = Math.max(1, Math.floor(prize.total) || 1)
      const limit = Number.isFinite(prize.maxDraw) ? Math.min(total, Math.floor(prize.maxDraw)) : total
      return [{ prize, gift: prize.gift, left: limit - (used.get(prize.id) ?? 0) }]
    })
    .filter((g) => g.left > 0)
}

/** 目前還能出場的人：在選定分區、未達中獎上限、本場還沒出場或跳過，而且至少有一份他能抽的獎品 */
function candidates(data, session, gifts = giftPool(data, session.prizeIds)) {
  const wins = new Map()
  for (const r of data.records) wins.set(r.person.id, (wins.get(r.person.id) ?? 0) + 1)
  const limit = Math.max(1, Number(data.settings.draw?.maxWinsPerPerson) || 1)
  const out = new Set([...session.history.map((h) => h.person.id), ...session.skipped.map((s) => s.id)])
  const prizes = [...new Set(gifts.map((g) => g.prize))]
  return data.people.filter(
    (p) =>
      (session.zone === null || inZone(p, session.zone)) &&
      (wins.get(p.id) ?? 0) < limit &&
      !out.has(p.id) &&
      prizes.some((prize) => canTake(p, prize)),
  )
}

const pick = (list) => list[randomInt(list.length)]

function shuffled(list) {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1)
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** 每一份獎品的機會相同：剩 9 份禮券、1 台電視時，抽到電視的機率是 1/10 */
function pickGift(gifts) {
  let n = randomInt(gifts.reduce((sum, g) => sum + g.left, 0))
  return gifts.find((g) => (n -= g.left) < 0)
}

/* ---------------- 存取與廣播 ---------------- */

const load = () => {
  const state = readJson(FILE, { version: 0, session: null })
  return { ...state, saved: Array.isArray(state.saved) ? state.saved : [] }
}

const isOpen = (session) => session.step !== 'finished'
const outline = ({ id, stepId, title, step, history, current, peopleLeft, giftsLeft }) => ({
  id, stepId, title, step, done: history.length, current, peopleLeft, giftsLeft,
})

function view({ version, session, saved }) {
  const sessions = [...saved, ...(session ? [session] : [])].map(outline)
  if (!session) return { version, session: null, sessions }
  const { queue, upcoming, history, ...rest } = session
  return { version, sessions, session: { ...rest, upcoming, history: history.slice(-VIEW_LIMIT), done: history.length } }
}

/** 重算還剩多少人、多少獎品，以及接下來的順序 */
function recount(session, data) {
  const gifts = giftPool(data, session.prizeIds)
  const waiting = candidates(data, session, gifts).filter((p) => p.id !== session.current?.id)
  if (session.order === 'relay' || !session.ordered) {
    session.peopleLeft = waiting.length
    session.upcoming = []
  } else {
    const byId = new Map(waiting.map((p) => [p.id, p]))
    const next = session.queue.map((id) => byId.get(id)).filter(Boolean)
    session.peopleLeft = next.length
    session.upcoming = next.slice(0, VIEW_LIMIT).map(brief)
  }
  session.giftsLeft = gifts.reduce((sum, g) => sum + g.left, 0)
  return session
}

function save(session, data, saved = load().saved) {
  if (session) recount(session, data)
  const next = { version: Math.max(load().version + 1, Date.now()), session, saved }
  writeJson(FILE, next)
  const payload = view(next)
  broadcastRaw('relay', payload)
  return payload
}

export const relayView = () => view(load())

/** 切換場次前的提醒用：暫停期間獎品或人可能已在別處抽掉，每一場都重新計算 */
export function relayViewFresh() {
  const { version, session, saved } = load()
  const data = readAll()
  return view({ version, session: session && recount(session, data), saved: saved.map((s) => recount(s, data)) })
}

/* ---------------- 流程 ---------------- */

function finish(session) {
  session.step = 'finished'
  session.current = null
  session.roll = []
}

/** 讓指定的人出場，等他抽獎 */
function call(session, person) {
  session.current = brief(person)
  session.step = 'gift'
  session.roll = []
}

/** 照已排好的順序叫下一位；輪到時已不符資格（被移出名單、別處中獎、沒有可抽的獎品）就略過並留下紀錄 */
function callNext(session, data) {
  const ready = new Map(candidates(data, session).map((p) => [p.id, p]))
  while (ready.size && session.queue.length) {
    const id = session.queue.shift()
    if (ready.has(id)) return call(session, ready.get(id))
    if (session.skipped.some((s) => s.id === id) || session.history.some((h) => h.person.id === id)) continue
    const person = data.people.find((p) => p.id === id)
    if (person) session.skipped.push({ ...brief(person), reason: 'ineligible' })
  }
  return finish(session)
}

function rollPerson(session, data) {
  const list = candidates(data, session)
  if (!list.length) return finish(session)
  session.current = null
  session.step = 'rolling-person'
  session.roll = shuffled(list).slice(0, ROLL_NAMES).map(brief)
}

/** 目前這位不抽了，換下一位 */
function nextTurn(session, data) {
  if (session.order !== 'relay') return callNext(session, data)
  if (!candidates(data, session).length) return finish(session)
  session.current = null
  session.step = 'person'
}

function giftsForCurrent(session, data) {
  const person = candidates(data, session).find((p) => p.id === session.current.id)
  const gifts = person ? giftPool(data, session.prizeIds).filter((g) => canTake(person, g.prize)) : []
  return { person, gifts }
}

const describe = (g) => ({ prizeName: g.prize.name, gift: g.gift })

function press(session, data) {
  switch (session.step) {
    case 'person':
      return rollPerson(session, data)

    case 'rolling-person': {
      const list = candidates(data, session)
      if (!list.length) return finish(session)
      if (session.order === 'relay') return call(session, pick(list))
      session.queue = shuffled(list).map((p) => p.id)
      session.ordered = true
      session.step = 'order'
      session.roll = []
      return
    }

    case 'order':
      return callNext(session, data)

    case 'gift': {
      const { gifts } = giftsForCurrent(session, data)
      if (!gifts.length) throw new RelayError(`${session.current.name} 目前沒有可抽的獎品，請按「跳過」換下一位`)
      session.turn = randomUUID()
      session.step = 'rolling-gift'
      session.roll = shuffled(gifts).slice(0, ROLL_NAMES).map(describe)
      return
    }

    case 'rolling-gift': {
      // 上次寫完記錄後、存進度前就斷電：沿用已寫入的結果，不再抽一次
      let record = data.records.find((r) => r.round === session.turn)
      if (!record) {
        const { person, gifts } = giftsForCurrent(session, data)
        if (!gifts.length) {
          session.step = 'gift'
          session.roll = []
          return
        }
        const g = pickGift(gifts)
        record = {
          id: randomUUID(),
          person: { ...person },
          prizeId: g.prize.id,
          prizeName: g.prize.name,
          gift: g.gift,
          ...(g.giftId ? { giftId: g.giftId } : {}),
          round: session.turn,
          relayId: session.id,
          relayTitle: session.title,
          time: new Date().toISOString(),
        }
        const { rev } = writeSections({ appendRecords: [record] })
        data.records.push(record)
        // 沿用既有的資料變更通知，讓各裝置重新載入中獎記錄
        broadcastRaw('live', { t: 'dataInvalidate', from: 'server', rev })
      }
      session.history.push({
        person: brief(record.person),
        prizeId: record.prizeId,
        prizeName: record.prizeName,
        gift: record.gift,
      })
      session.step = 'result'
      session.roll = []
      return
    }

    case 'result':
      return session.order === 'relay' ? rollPerson(session, data) : callNext(session, data)

    default:
      throw new RelayError('這場接力抽獎已經結束')
  }
}

/** 依設定開一場新的；沒有人或沒有獎品可抽時直接說明原因 */
function open(data, input, { stepId = null, title }) {
  if (!ORDERS.has(input.order)) throw new RelayError('請選擇出場順序')
  const planned = plan(data, input)
  if (!planned.session.prizeIds.length) throw new RelayError('請至少選一個獎項')
  if (!planned.summary.gifts) throw new RelayError('選定的獎項已經抽完')
  if (!planned.people.length) throw new RelayError('沒有符合資格、還能中獎的人')
  const ordered = input.order === 'list'
  return {
    ...planned.session,
    id: randomUUID(),
    stepId,
    title,
    order: input.order,
    ordered,
    queue: ordered ? planned.people.map((p) => p.id) : [],
    step: ordered ? 'order' : 'person',
    current: null,
    roll: [],
  }
}

/** 把目前這場收起來；臨時場次抽完後不必保留（得主都在中獎記錄裡） */
function shelve(session, saved) {
  if (!session || (!isOpen(session) && !session.stepId)) return saved
  if (session.step.startsWith('rolling')) throw new RelayError('抽獎進行中，請先停止')
  return [...saved, session]
}

/** 離開期間，等著上台的人可能已在別處中獎或被移出名單：回來時換下一位，不讓流程卡住 */
function restore(session, data) {
  if (session.step !== 'gift' || giftsForCurrent(session, data).gifts.length) return session
  session.skipped.push({ ...session.current, reason: 'ineligible' })
  nextTurn(session, data)
  return session
}

/** 進入流程裡的接力環節：抽到一半的接著抽，否則依環節設定開新的一場 */
function enter(data, state, stepId) {
  const { session, saved } = state
  if (session?.stepId === stepId) return { session, saved }
  const step = data.settings.flow?.steps?.find((s) => s.id === stepId && s.kind === 'relay')
  if (!step) throw new RelayError('找不到這個接力抽獎環節')
  const kept = shelve(session, saved)
  const found = kept.find((s) => s.stepId === stepId)
  if (found) return { session: restore(found, data), saved: kept.filter((s) => s !== found) }
  // 環節沒有另外取名時，用獎項名稱當場次名稱
  const names = data.prizes.filter((p) => step.relay?.prizeIds?.includes(p.id)).map((p) => p.name).join('、')
  const title = step.title?.trim() || names || '接力抽獎'
  try {
    return { session: open(data, step.relay ?? {}, { stepId, title }), saved: kept }
  } catch (error) {
    throw new RelayError(`「${title}」無法開始：${error.message}。請修改環節設定，或直接投放其他環節`)
  }
}

/** 設定頁的試算：有多少人、多少份獎品，會不會有人輪不到 */
function plan(data, input) {
  const zone = typeof input.zone === 'string' ? input.zone : null
  const prizeIds = Array.isArray(input.prizeIds) ? input.prizeIds.filter((id) => data.prizes.some((p) => p.id === id)) : []
  const session = { zone, prizeIds, history: [], skipped: [] }
  const gifts = giftPool(data, prizeIds)
  const people = candidates(data, session, gifts)
  return {
    session,
    people,
    summary: {
      members: data.people.filter((p) => zone === null || inZone(p, zone)).length,
      people: people.length,
      gifts: gifts.reduce((sum, g) => sum + g.left, 0),
    },
  }
}

let autoStop = null

/** 沿用抽獎規則的「自動停止秒數」 */
function scheduleAutoStop(payload, data) {
  clearTimeout(autoStop)
  const seconds = Number(data.settings.draw?.autoStopSeconds) || 0
  if (seconds <= 0 || !payload.session?.step.startsWith('rolling')) return
  autoStop = setTimeout(() => {
    try {
      relayAction({ action: 'press', expect: payload.version })
    } catch {
      /* 已經有人先按下停止，或這場已經結束 */
    }
  }, Math.max(1, seconds) * 1000)
  autoStop.unref()
}

export function relayAction(input) {
  const { action } = input
  const data = readAll()
  if (action === 'preview') return plan(data, input).summary

  const state = load()
  if (input.expect !== undefined && input.expect !== state.version) {
    throw new RelayError('畫面已更新，請再確認一次', 409)
  }
  let { session, saved } = state

  if (action === 'start') {
    if (session && isOpen(session)) throw new RelayError('已有一場接力抽獎正在進行，請先結束', 409)
    const time = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })
    const opened = open(data, input, { title: `臨時接力 ${time}` })
    saved = shelve(session, saved)
    session = opened
  } else if (action === 'enter') {
    ;({ session, saved } = enter(data, state, input.stepId))
  } else if (action === 'pause') {
    saved = shelve(session, saved)
    session = null
  } else if (action === 'resume') {
    const found = saved.find((s) => s.id === input.id)
    if (!found) throw new RelayError('找不到這一場')
    saved = shelve(session, saved).filter((s) => s !== found)
    session = restore(found, data)
  } else if (action === 'discard') {
    // 只清掉進度，讓環節可以重新設定、重新開始；已寫入的中獎記錄不受影響
    saved = saved.filter((s) => s.id !== input.id)
    if (session?.id === input.id) session = null
  } else if (action === 'end') {
    // 流程裡的場次留著顯示「已完成」；臨時場次直接收掉
    if (session?.stepId) {
      finish(session)
      saved = [...saved, session]
    }
    session = null
  } else {
    if (!session) throw new RelayError('目前沒有進行中的接力抽獎', 409)
    if (action === 'press') {
      press(session, data)
    } else if (action === 'skip') {
      if (session.step !== 'gift') throw new RelayError('只有在等待上台的人抽獎時才能跳過')
      session.skipped.push({ ...session.current, reason: 'absent' })
      nextTurn(session, data)
    } else if (action === 'recall') {
      // 跳過的人回來了：接力時重新可被抽到，排好順序時排到最後
      const found = session.skipped.find((s) => s.id === input.personId && s.reason === 'absent')
      if (!found) throw new RelayError('找不到這位跳過的人')
      if (session.step.startsWith('rolling')) throw new RelayError('抽獎進行中，請先停止')
      session.skipped = session.skipped.filter((s) => s !== found)
      if (session.ordered && session.order !== 'relay') session.queue.push(found.id)
      if (session.step === 'finished') session.step = session.ordered ? 'order' : 'person'
    } else {
      throw new RelayError('無效的操作')
    }
  }

  const payload = save(session, data, saved)
  scheduleAutoStop(payload, data)
  return payload
}

/** 清空中獎記錄（例如彩排後重來）時，所有場次的進度也要一起歸零 */
export function resetRelay() {
  const { session, saved } = load()
  if (session || saved.length) save(null, null, [])
}

/** 開啟程式時收起上次已經抽完的場次；進行中的保留，可以接著抽 */
export function shelveFinishedRelay() {
  const { session, saved } = load()
  if (session && !isOpen(session)) save(null, null, shelve(session, saved))
}
