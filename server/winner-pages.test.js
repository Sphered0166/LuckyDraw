/**
 * 得主名單分頁：一頁放不下時照設定好的欄位排序，同一個部門（或分區）盡量放在同一頁，
 * 主持人可以一頁一頁請該部門看螢幕。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { effectiveWinnerSort, paginateWinners, pageOfWinner } from '../src/lib/winnerPages.ts'

const ROSTER = { hasId: true, hasDept: true, zones: ['主管', '資深'] }
const person = (id, dept, zones) => ({ id, name: `員工${id}`, dept, ...(zones ? { zones } : {}) })
const crowd = (dept, n, start = 0) => Array.from({ length: n }, (_, i) => person(`${dept}${String(start + i).padStart(3, '0')}`, dept))
const shuffle = (list) => [...list].sort((a, b) => ((a.id.charCodeAt(a.id.length - 1) * 7 + a.id.length) % 5) - ((b.id.charCodeAt(b.id.length - 1) * 7 + b.id.length) % 5))
const pages = (winners, sort, capacity, roster = ROSTER) => paginateWinners(winners, { sort, capacity, roster })

test('一頁放得下：不分頁、不重排，照抽出的順序', () => {
  const winners = [person('3', '業務部'), person('1', '研發部'), person('2', '業務部')]
  const result = pages(winners, 'dept', 10)
  assert.equal(result.length, 1)
  assert.deepEqual(result[0].people, winners)
  assert.equal(result[0].label, '')
})

test('照部門：同部門排在一起，頁面標出這一頁是哪些部門；放得下就不拆開一個部門', () => {
  const winners = shuffle([...crowd('研發部', 6), ...crowd('業務部', 5), ...crowd('行政部', 3), ...crowd('財務部', 2)])
  const result = pages(winners, 'dept', 8)
  // 每個部門都完整待在同一頁；一頁最多 8 人
  for (const page of result) assert.ok(page.people.length <= 8)
  for (const dept of ['研發部', '業務部', '行政部', '財務部']) {
    assert.equal(result.filter((page) => page.people.some((p) => p.dept === dept)).length, 1, dept)
  }
  assert.equal(result.flatMap((page) => page.people).length, 16)
  // 同一頁裡同部門連在一起，部門內照工號
  for (const page of result) {
    const ids = page.people.map((p) => p.id)
    const byDept = Map.groupBy(page.people, (p) => p.dept)
    assert.deepEqual(ids, [...byDept.values()].flatMap((list) => list.map((p) => p.id).sort()))
  }
  assert.ok(result.every((page) => page.label))
})

test('一個部門比一頁還多：平均拆成幾頁並標示第幾頁，最後一頁的空位讓給下一個部門', () => {
  const winners = shuffle([...crowd('研發部', 25), ...crowd('業務部', 2)])
  const result = pages(winners, 'dept', 10)
  const research = result.filter((page) => page.people.some((p) => p.dept === '研發部'))
  assert.equal(research.length, 3)
  assert.deepEqual(research.map((page) => page.people.filter((p) => p.dept === '研發部').length), [9, 9, 7])
  assert.match(research[0].label, /研發部（1\/3）/)
  assert.match(research[2].label, /研發部（3\/3）/)
  assert.ok(result.every((page) => page.people.length <= 10))
})

test('很多小部門擠在同一頁：標題只列前幾個，再說共幾個部門', () => {
  const winners = Array.from({ length: 12 }, (_, i) => person(String(i), `第${i + 10}課`)).concat(crowd('大部門', 12))
  const result = pages(winners, 'dept', 12)
  const crowded = result.find((page) => new Set(page.people.map((p) => p.dept)).size > 3)
  assert.match(crowded.label, /等 \d+ 個部門$/)
})

test('照工號、照姓名：整份排好平均分頁，標出這一頁的範圍', () => {
  const winners = shuffle(crowd('A', 25))
  const byId = pages(winners, 'id', 10)
  assert.deepEqual(byId.map((page) => page.people.length), [9, 9, 7])
  assert.deepEqual(byId.flatMap((page) => page.people.map((p) => p.id)), winners.map((p) => p.id).sort())
  assert.equal(byId[0].label, '工號 A000 ～ A008')
  const byName = pages([person('2', '', undefined), person('10', ''), person('1', '')].map((p, i) => ({ ...p, name: ['王小明', '丁一', '林大同'][i] })), 'name', 2)
  assert.equal(byName.flatMap((page) => page.people).length, 3)
  assert.match(byName[0].label, / ～ /)
})

test('工號照數字大小排：A2 在 A10 前面', () => {
  const winners = ['A10', 'A2', 'A1', 'A20', 'A3'].map((id) => person(id, ''))
  assert.deepEqual(pages(winners, 'id', 3).flatMap((page) => page.people.map((p) => p.id)), ['A1', 'A2', 'A3', 'A10', 'A20'])
})

test('照分區：照設定好的分區順序；屬於好幾個分區的人算在排最前面的那一個，沒有分區的排最後', () => {
  const winners = [person('1', 'x'), person('2', 'x', ['資深']), person('3', 'x', ['資深', '主管']), person('4', 'x', ['主管']), person('5', 'x', ['資深'])]
  const result = pages(winners, 'zone', 2)
  assert.deepEqual(result.flatMap((page) => page.people.map((p) => p.id)), ['3', '4', '2', '5', '1'])
  assert.deepEqual(result.map((page) => page.label), ['主管', '資深', '未分區'])
})

test('照分區時得主的分區以現在的名單為準（記錄裡存的是抽出當時的）', () => {
  const winners = [person('1', 'x', ['資深']), person('2', 'x'), person('3', 'x')]
  const now = new Map([['1', ['主管']], ['2', ['資深']]])
  const result = paginateWinners(winners, { sort: 'zone', capacity: 1, roster: ROSTER, zonesOf: (p) => now.get(p.id) })
  assert.deepEqual(result.map((page) => [page.label, page.people[0].id]), [['主管', '1'], ['資深', '2'], ['未分區', '3']])
})

test('抽出順序：不重排，平均分頁', () => {
  const winners = shuffle(crowd('A', 7))
  const result = pages(winners, 'draw', 3)
  assert.deepEqual(result.flatMap((page) => page.people), winners)
  assert.deepEqual(result.map((page) => page.people.length), [3, 3, 1])
  assert.ok(result.every((page) => page.label === ''))
})

test('名單沒有那個欄位時改用下一個有的：部門 → 工號 → 姓名；沒設定過就照部門', () => {
  assert.equal(effectiveWinnerSort(undefined, ROSTER), 'dept')
  assert.equal(effectiveWinnerSort('亂填', ROSTER), 'dept')
  assert.equal(effectiveWinnerSort('dept', { hasId: true, hasDept: false, zones: [] }), 'id')
  assert.equal(effectiveWinnerSort('dept', { hasId: false, hasDept: false, zones: [] }), 'name')
  assert.equal(effectiveWinnerSort('zone', { hasId: true, hasDept: true, zones: [] }), 'dept')
  assert.equal(effectiveWinnerSort('zone', ROSTER), 'zone')
  assert.equal(effectiveWinnerSort('draw', { hasId: false, hasDept: false, zones: [] }), 'draw')
})

test('沒填部門的人歸在「未填部門」，排最後', () => {
  const result = pages([person('1', ''), person('2', '研發部'), person('3', ' ')], 'dept', 2)
  assert.deepEqual(result.map((page) => page.label), ['研發部', '未填部門'])
})

test('找某個人在第幾頁（揭曉後想直接翻到他）', () => {
  const winners = shuffle([...crowd('研發部', 6), ...crowd('業務部', 5)])
  const result = pages(winners, 'dept', 6)
  assert.equal(pageOfWinner(result, '研發部000'), result.findIndex((page) => page.people.some((p) => p.id === '研發部000')))
  assert.equal(pageOfWinner(result, '不存在'), -1)
})

test('容量不合理（0、負數、不是數字）：當成一頁一個人，不會卡住', () => {
  for (const capacity of [0, -3, Number.NaN]) {
    const result = pages(crowd('A', 3), 'id', capacity)
    assert.equal(result.length, 3)
  }
})

test('兩千人照部門分頁：很快算完，而且一個人都不少', () => {
  const winners = shuffle(Array.from({ length: 2000 }, (_, i) => person(String(i).padStart(4, '0'), `部門${i % 37}`)))
  const started = Date.now()
  const result = pages(winners, 'dept', 60)
  assert.ok(Date.now() - started < 500)
  assert.equal(new Set(result.flatMap((page) => page.people.map((p) => p.id))).size, 2000)
  assert.ok(result.every((page) => page.people.length >= 1 && page.people.length <= 60))
})
