/**
 * 中獎記錄存的是抽出當下的獎項名稱與人員資料。
 * 之後改了獎項名稱、修正了姓名或部門，中獎記錄頁與匯出的名單要顯示現在的內容。
 *
 * 只在顯示與匯出時換上，不改寫記錄檔：整份記錄重寫一次，會把別台剛抽出、這台還沒同步到的得主蓋掉。
 * 獎品說明不跟著換：那是當時實際抽到的東西。作廢的記錄只換獎項名稱。
 */

import type { Person, Prize, WinRecord, Winner } from '../store/types'

type Current = { people: readonly Person[]; prizes: readonly Pick<Prize, 'id' | 'name'>[] }

/**
 * 作廢的記錄，姓名與部門照當時的內容：有效的記錄會把人留在名單上、工號也鎖住，照工號找一定是同一個人；
 * 作廢之後那個人可以被移除、改工號，同一個工號可能換成別人。
 */
const isVoided = (record: WinRecord) => 'voidedAt' in record

/** 換上現在的獎項名稱、姓名與部門；獎項或人已經不在時照記錄當時的內容。沒有變的記錄沿用原物件 */
export function currentRecords<T extends WinRecord>(records: readonly T[], { people, prizes }: Current): T[] {
  const prizeNames = new Map(prizes.map((p) => [p.id, p.name]))
  const byId = new Map(people.map((p) => [p.id, p]))
  return records.map((record) => {
    const prizeName = prizeNames.get(record.prizeId) ?? record.prizeName
    const now = isVoided(record) ? undefined : byId.get(record.person.id)
    const person = now && (now.name !== record.person.name || now.dept !== record.person.dept) ? { ...record.person, name: now.name, dept: now.dept } : record.person
    return prizeName === record.prizeName && person === record.person ? record : { ...record, prizeName, person }
  })
}

/** 揭曉畫面上的得主換上現在的姓名與部門。都沒有變時回傳原本的陣列，畫面不必重排 */
export function currentWinners(winners: Winner[], people: readonly Person[]): Winner[] {
  if (!winners.length) return winners
  const byId = new Map(people.map((p) => [p.id, p]))
  let changed = false
  const next = winners.map((winner) => {
    const now = byId.get(winner.id)
    if (!now || (now.name === winner.name && now.dept === winner.dept)) return winner
    changed = true
    return { ...winner, name: now.name, dept: now.dept }
  })
  return changed ? next : winners
}
