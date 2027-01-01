/**
 * 名額抽不抽得滿：分區互相重疊時，每個獎項各自看都夠人，合起來卻不夠。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { fillableSlots } from '../src/lib/slotCheck.ts'

const prize = (total, zones, maxDraw = total) => ({ total, maxDraw, ...(zones ? { zones } : {}) })
const person = (id, ...zones) => ({ id, name: id, dept: '', ...(zones.length ? { zones } : {}) })
const crowd = (n, ...zones) => Array.from({ length: n }, (_, i) => person(`${zones.join('')}-${i}`, ...zones))

test('不分區：名額比人少就抽得滿，比人多就只能抽出人數那麼多', () => {
  assert.equal(fillableSlots([prize(3), prize(2)], crowd(10), 1), 5)
  assert.equal(fillableSlots([prize(8), prize(5)], crowd(10), 1), 10)
})

test('兩個分區是同一批人：各自看都夠，合起來只抽得出人數那麼多', () => {
  const people = [person('甲', 'A', 'B'), person('乙', 'A', 'B'), person('丙')]
  const prizes = [prize(2, ['A']), prize(2, ['B']), prize(2, ['A', 'B']), prize(3)]
  assert.equal(fillableSlots(prizes, people, 1), 3)
  // 每人可以中 2 次：甲乙共 4 次可以給分區獎（6 個名額），丙 2 次只能給不分區的獎
  assert.equal(fillableSlots(prizes, people, 2), 6)
})

test('部分重疊：重疊的人該讓給哪一區，由最大流決定，不是先到先得', () => {
  // A 區 3 人（其中 1 人也在 B 區）、B 區 2 人（含那 1 人）；A 區獎 3 個、B 區獎 1 個 → 4 個都抽得出去
  const people = [person('1', 'A'), person('2', 'A'), person('3', 'A', 'B'), person('4', 'B')]
  assert.equal(fillableSlots([prize(3, ['A']), prize(1, ['B'])], people, 1), 4)
  // B 區獎要 2 個：也抽得滿（3 號讓給 B 區的話 A 區只剩 2 人），合計最多 4 個
  assert.equal(fillableSlots([prize(3, ['A']), prize(2, ['B'])], people, 1), 4)
})

test('「未分區」也是一種資格；最大抽出量比數量小時照最大抽出量', () => {
  const people = [...crowd(2, 'A'), ...crowd(3)]
  assert.equal(fillableSlots([prize(5, [''])], people, 1), 3)
  assert.equal(fillableSlots([prize(5, ['', 'A'], 4)], people, 1), 4)
})

test('沒有人、沒有獎項、分區裡沒有人：0', () => {
  assert.equal(fillableSlots([], crowd(3), 1), 0)
  assert.equal(fillableSlots([prize(3)], [], 1), 0)
  assert.equal(fillableSlots([prize(3, ['沒人的分區'])], crowd(5, 'A'), 1), 0)
})

test('兩萬人、一百個獎項：很快算完', () => {
  const zones = Array.from({ length: 20 }, (_, i) => `Z${i}`)
  const people = Array.from({ length: 20000 }, (_, i) => person(String(i), zones[i % 20], zones[(i * 7) % 20]))
  const prizes = Array.from({ length: 100 }, (_, i) => prize(100, i % 3 ? [zones[i % 20]] : undefined))
  const started = Date.now()
  assert.equal(fillableSlots(prizes, people, 1), 10000)
  assert.ok(Date.now() - started < 2000)
})
