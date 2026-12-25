/**
 * 作廢中獎記錄：得主不在場、誤按開始時，把指定的記錄移出中獎記錄——獎品名額退回，可以重抽；
 * 作廢的記錄留在作廢清單（voided.json）備查。算法與 src/lib/voidPlan.ts 一致。
 *
 * 由伺服器一次完成，而不是讓畫面把整份記錄改好再存回來：
 * 管理端的畫面可能慢一步，整份存回會把大螢幕剛抽出的得主一起蓋掉。這裡只動指定的那幾筆。
 */

import { readAll, writeSections } from './store.js'
import { relayRolling, relayVoided } from './relay.js'
import { broadcastRaw } from './sse.js'

const MAX_ID_LENGTH = 100
/** 一次最多作廢幾筆（整輪一起作廢時會帶很多筆） */
const MAX_IDS = 10000

export class VoidError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH

/**
 * @param input.ids          要作廢的中獎記錄
 * @param input.removePeople 作廢的人一併移出名單，之後不會再被抽到；還有其他中獎記錄的人留著
 * @param input.redraw       接力抽獎的場次已經抽完時重新開啟，讓下一位接著抽
 */
export function voidRecords(input) {
  const ids = Array.isArray(input?.ids) ? [...new Set(input.ids.filter(isId))] : []
  if (!ids.length) throw new VoidError('請選擇要作廢的中獎記錄')
  if (ids.length > MAX_IDS) throw new VoidError(`一次最多作廢 ${MAX_IDS} 筆，請分次作廢`)
  if (relayRolling()) throw new VoidError('接力抽獎進行中，請先停止再作廢', 409)

  const data = readAll()
  const wanted = new Set(ids)
  const done = data.records.filter((r) => wanted.has(r.id))
  if (!done.length) throw new VoidError('找不到這筆中獎記錄，可能已經作廢', 404)

  const records = data.records.filter((r) => !wanted.has(r.id))
  const stillWinner = new Set(records.map((r) => r.person.id))
  const leaving = new Set(input.removePeople === true ? done.map((r) => r.person.id).filter((id) => !stillWinner.has(id)) : [])
  const people = leaving.size ? data.people.filter((p) => !leaving.has(p.id)) : data.people
  const voidedAt = new Date().toISOString()
  const entries = done.map((r) => ({ ...r, voidedAt, ...(leaving.has(r.person.id) ? { personRemoved: true } : {}) }))

  // 上次作廢若只寫到一半，作廢清單裡可能已經有同一筆：換成這次的，不重複
  const voided = [...data.voided.filter((r) => !wanted.has(r?.id)), ...entries]
  const saved = writeSections({ records, voided, ...(people === data.people ? {} : { people }) })
  try {
    relayVoided(done, { ...data, records, people }, { reopen: input.redraw === true })
  } catch (error) {
    // 記錄已經作廢並存檔：接力進度沒跟上也要照常回報成功，否則畫面會以為沒作廢而再按一次
    console.error('作廢後更新接力進度失敗：', error)
  }
  // 沿用既有的資料變更通知，讓各裝置重新載入
  broadcastRaw('live', { t: 'dataInvalidate', from: 'server', rev: saved.rev })
  return { ok: true, rev: saved.rev, voided: done.map((r) => r.id), removedPeople: data.people.length - people.length }
}
