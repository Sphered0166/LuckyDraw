/** 作廢中獎記錄的前端部分：作廢的算法、沒有後端時的作廢、作廢清單的存取與匯出 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test, { beforeEach } from 'node:test'
import { build } from 'esbuild'
import { recordsToCsv } from '../src/lib/csv.ts'
import { planVoid, roundMates } from '../src/lib/voidPlan.ts'

const out = await build({
  entryPoints: [path.resolve(import.meta.dirname, '../src/store/useStore.ts')],
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { useStore } = await import(
  `data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`
)
const s = () => useStore.getState()

const people = Array.from({ length: 8 }, (_, i) => ({ id: `E${i + 1}`, name: `員工${i + 1}`, dept: '研發部' }))
const prizes = [
  { id: 'small', name: '三等獎', gift: '禮盒', total: 5, maxDraw: 5 },
  { id: 'big', name: '特等獎', gift: '大獎', total: 1, maxDraw: 1 },
]
const rec = (id, person, prizeId, round) => {
  const prize = prizes.find((p) => p.id === prizeId)
  return { id, person: people.find((p) => p.id === person), prizeId, prizeName: prize.name, gift: prize.gift, round, time: '2026-01-01T12:00:00.000Z' }
}
/** 三等獎 5 份一輪抽完 */
const records = ['E1', 'E2', 'E3', 'E4', 'E5'].map((person, i) => rec(`r${i + 1}`, person, 'small', 'roundA'))
const NOW = '2026-01-01T13:00:00.000Z'

beforeEach(() => {
  s().resetAll()
  s().applyRemote({ people, prizes, records, voided: [], selectedPrizeId: 'small', roster: { hasId: true, hasDept: true, zones: [] }, flow: { steps: [], activeStepId: null, slideIndex: 0, prizesLoaded: true } })
  s().syncBatchToPrize()
})

test('作廢的算法：移出指定的記錄並記下時間，不改動傳入的資料', () => {
  const data = { records, voided: [], people }
  const plan = planVoid(data, ['r2'], {}, NOW)
  assert.deepEqual(plan.records.map((r) => r.id), ['r1', 'r3', 'r4', 'r5'])
  assert.deepEqual(plan.voided, [{ ...records[1], voidedAt: NOW }])
  assert.equal(plan.people, people, '沒有要移出的人時沿用原本的名單')
  assert.equal(plan.removedPeople, 0)
  assert.equal(data.records.length, 5)
  assert.equal(planVoid(data, ['nope'], {}, NOW), null, '沒有符合的記錄')
})

test('作廢的算法：移出名單時，還有其他中獎記錄的人留著', () => {
  const twice = [...records, rec('r6', 'E1', 'big', 'roundB')]
  const plan = planVoid({ records: twice, voided: [], people }, ['r1', 'r2'], { removePeople: true }, NOW)
  assert.deepEqual(plan.people.map((p) => p.id), ['E1', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8'])
  assert.equal(plan.removedPeople, 1)
  assert.deepEqual(plan.voided.map((r) => [r.id, r.personRemoved === true]), [['r1', false], ['r2', true]])
})

test('同一輪的記錄', () => {
  const mixed = [...records, rec('r6', 'E6', 'big', 'roundB')]
  assert.deepEqual(roundMates(mixed, 'r3').map((r) => r.id), ['r1', 'r2', 'r3', 'r4', 'r5'])
  assert.deepEqual(roundMates(mixed, 'r6').map((r) => r.id), ['r6'])
  assert.deepEqual(roundMates(mixed, 'nope'), [])
})

test('沒有後端時由 store 作廢：名額退回，本輪人數跟著變', () => {
  assert.equal(s().batch, 1, '抽完時本輪人數是 1')
  const res = s().voidRecords(['r1', 'r2', 'r3'])
  assert.deepEqual([res.ok, res.count, res.removedPeople], [true, 3, 0])
  assert.deepEqual(s().records.map((r) => r.id), ['r4', 'r5'])
  assert.deepEqual(s().voided.map((r) => r.id), ['r1', 'r2', 'r3'])
  assert.equal(s().batch, 3, '退回 3 個名額')
  assert.equal(s().voidRecords(['r1']).ok, false, '已經作廢的不能再作廢')
})

test('有中獎記錄的人要先作廢才能移除', () => {
  const blocked = s().removePerson('E1')
  assert.equal(blocked.ok, false)
  assert.match(blocked.reason, /作廢/)
  s().voidRecords(['r1'])
  assert.equal(s().removePerson('E1').ok, true)
})

test('作廢並移出名單', () => {
  const res = s().voidRecords(['r1'], { removePeople: true })
  assert.equal(res.removedPeople, 1)
  assert.ok(!s().people.some((p) => p.id === 'E1'))
  assert.equal(s().voided[0].personRemoved, true)
})

test('作廢清單隨資料同步、備份與清空', () => {
  s().voidRecords(['r1'])
  assert.deepEqual(s().exportData().voided.map((r) => r.id), ['r1'], '備份裡有作廢清單')

  const backup = JSON.parse(JSON.stringify(s().exportData()))
  s().clearRecords()
  assert.deepEqual([s().records.length, s().voided.length], [0, 0], '清空中獎記錄時一起清空')

  s().importBackup(backup)
  assert.deepEqual(s().voided.map((r) => r.id), ['r1'])
  const { voided: _voided, ...old } = backup
  s().importBackup(old)
  assert.deepEqual(s().voided, [], '舊版備份沒有作廢清單，不沿用目前的')

  s().applyRemote({ voided: backup.voided })
  assert.deepEqual(s().voided.map((r) => r.id), ['r1'], '別台裝置同步過來')
  s().applyRemote({ people })
  assert.deepEqual(s().voided.map((r) => r.id), ['r1'], '沒帶作廢清單的同步不影響')
})

test('匯出中獎名單：有作廢的記錄時列在最後並標明', () => {
  const plain = recordsToCsv(records.slice(0, 1), { hasId: true, hasDept: true })
  assert.ok(!plain.includes('備註'), '沒有作廢記錄時欄位不變')

  const voided = [{ ...records[1], voidedAt: NOW }]
  const rows = recordsToCsv(records.slice(0, 1), { hasId: true, hasDept: true }, voided).replace(/^\uFEFF/, '').split('\r\n')
  assert.equal(rows.length, 3)
  assert.ok(rows[0].endsWith('"備註"'))
  assert.ok(rows[1].startsWith('"員工1"') && rows[1].endsWith('""'))
  assert.ok(rows[2].startsWith('"員工2"') && rows[2].endsWith('"已作廢"'))
})

test('作廢別的獎項的記錄：不動目前獎項手動調過的本輪人數', () => {
  s().resetAll()
  s().applyRemote({
    people: Array.from({ length: 20 }, (_, i) => ({ id: `E${i}`, name: `員工${i}`, dept: '部' })),
    prizes: [{ id: 'a', name: '頭獎', gift: '禮', total: 1, maxDraw: 1 }, { id: 'b', name: '普獎', gift: '禮', total: 10, maxDraw: 10 }],
    records: [{ id: 'r1', person: { id: 'E0', name: '員工0', dept: '部' }, prizeId: 'a', prizeName: '頭獎', gift: '禮', round: 'R1', time: '2026-01-01T00:00:00.000Z' }],
    voided: [], selectedPrizeId: 'b',
  })
  s().setBatch(4)
  assert.equal(s().voidRecords(['r1']).ok, true)
  assert.equal(s().batch, 4)
})
