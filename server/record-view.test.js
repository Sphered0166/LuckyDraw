/**
 * 中獎記錄存的是抽出當下的獎項名稱與人員資料。
 * 之後改了獎項名稱、修正了姓名或部門，中獎記錄頁與匯出的名單要跟著現在的內容，不能還是舊的。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { currentRecords, currentWinners } from '../src/lib/recordView.ts'
import { recordsToCsv } from '../src/lib/csv.ts'

const people = [{ id: '001', name: '王曉明', dept: '設計部' }, { id: '002', name: '李小華', dept: '市場部' }]
const prizes = [{ id: 'a', name: '特等獎', gift: '電視', total: 1, maxDraw: 1 }]
const win = (id, person, extra = {}) => ({ id, person, prizeId: 'a', prizeName: '頭獎', gift: '電視', round: id, time: '2026-01-01T12:00:00.000Z', ...extra })
const old = { id: '001', name: '王小明', dept: '研發部' }

test('獎項改名、人員資料修正之後：記錄顯示現在的名稱，獎品仍是當時抽到的', () => {
  const [r] = currentRecords([win('r1', old)], { people, prizes })
  assert.deepEqual([r.prizeName, r.person.name, r.person.dept, r.gift], ['特等獎', '王曉明', '設計部', '電視'])
})

test('獎項或人已經不在了：照記錄當時的內容顯示', () => {
  const gone = win('r2', { id: '777', name: '已離開', dept: '舊部門' }, { prizeId: 'deleted', prizeName: '加碼獎' })
  const [r] = currentRecords([gone], { people, prizes })
  assert.deepEqual([r.prizeName, r.person.name, r.person.dept], ['加碼獎', '已離開', '舊部門'])
})

test('作廢的記錄：姓名與部門照當時的內容（那個工號之後可能換了別人），獎項名稱跟著現在的', () => {
  const voided = [win('v1', old, { voidedAt: '2026-01-01T13:00:00.000Z', personRemoved: true }), win('v2', old, { voidedAt: '2026-01-01T13:00:00.000Z' })]
  for (const r of currentRecords(voided, { people, prizes })) {
    assert.deepEqual([r.person.name, r.person.dept, r.prizeName], ['王小明', '研發部', '特等獎'])
  }
})

test('內容沒有變的記錄沿用原物件；匯出的名單用的是現在的名稱', () => {
  const same = win('r3', people[1], { prizeName: '特等獎' })
  const list = [same, win('r1', old)]
  const out = currentRecords(list, { people, prizes })
  assert.equal(out[0], same)
  const csv = recordsToCsv(out, { hasId: true, hasDept: true })
  assert.ok(csv.includes('王曉明') && csv.includes('設計部') && !csv.includes('王小明') && !csv.includes('頭獎'))
})

test('揭曉畫面的得主：更正姓名後顯示現在的，抽到的獎品不變；沒有變時沿用原陣列', () => {
  const winners = [{ ...old, gift: '電視' }, { id: '999', name: '已移除', dept: '部' }]
  assert.deepEqual(currentWinners(winners, people), [{ id: '001', name: '王曉明', dept: '設計部', gift: '電視' }, winners[1]])
  const same = [people[1]]
  assert.equal(currentWinners(same, people), same)
})
