/**
 * 示範名單：第一次開啟與「恢復初始狀態」會放進示範資料讓人試用。
 * 匯入正式名單時要能認出並移除，否則會混在一起被抽到，工號相同時正式名單還會匯不進來。
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test, { beforeEach } from 'node:test'
import { build } from 'esbuild'
import { defaultPeople } from './defaults.js'
import { demoPeople, parsePeople } from '../src/lib/csv.ts'
import { SAMPLE_STARTERS, isSamplePerson, leavingAfterImport, removableSamples, rosterBeforeImport } from '../src/lib/sampleRoster.ts'

const out = await build({
  entryPoints: [path.resolve(import.meta.dirname, '../src/store/useStore.ts')],
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { useStore } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)
const s = () => useStore.getState()

const real = { id: 'A1', name: '王大明', dept: '業務部' }
const winner = { id: 'A2', name: '李小華', dept: '研發部' }
const win = (id, person) => ({ id, person, prizeId: 'p', prizeName: '普獎', gift: '禮盒', round: `round-${id}`, time: '2026-01-01T12:00:00.000Z' })
const ids = (list) => list.map((p) => p.id)

test('示範名單對照表和伺服器第一次開啟時放進去的名單一致', () => {
  assert.deepEqual(SAMPLE_STARTERS, defaultPeople())
})

test('認得出示範資料：兩份示範名單裡的人都算，工號相同但不是同一個人的不算', () => {
  assert.ok(defaultPeople().every(isSamplePerson))
  assert.ok(demoPeople(300).every(isSamplePerson))
  assert.equal(isSamplePerson({ id: '0001', name: '王大明', dept: '業務部' }), false, '工號相同、姓名不同')
  assert.equal(isSamplePerson({ id: '0001', name: '陳子涵', dept: '業務部' }), false, '部門不同')
  assert.equal(isSamplePerson({ id: '0001', name: '陳子涵', dept: '市場部', zones: ['資深'] }), true, '加了分區還是示範資料')
  assert.equal(isSamplePerson(real), false)
})

test('可以移除的示範資料：已有中獎記錄的要留著', () => {
  const people = [...defaultPeople(), real]
  const list = removableSamples(people, [win('r1', people[0])])
  assert.equal(list.length, 11)
  assert.ok(!ids(list).includes('0001') && !ids(list).includes('A1'))
})

test('匯入前的名單：保留、先移除示範資料，或整份換掉；已中獎的人一律留著', () => {
  const people = [...defaultPeople(), real, winner]
  const records = [win('r1', winner)]
  const keep = rosterBeforeImport(people, records, 'keep')
  assert.deepEqual([keep.base.length, keep.removed.length], [14, 0])

  const samples = rosterBeforeImport(people, records, 'samples')
  assert.deepEqual(ids(samples.base), ['A1', 'A2'])
  assert.equal(samples.removed.length, 12)

  const replace = rosterBeforeImport(people, records, 'replace')
  assert.deepEqual(ids(replace.base), ['A2'], '已中獎的人不能移除，否則中獎記錄對不上名單')
  assert.equal(replace.removed.length, 13)
})

test('正式名單的工號和示範資料相同：先移除示範資料就能匯入', () => {
  const people = defaultPeople()
  const raw = '王大明,業務部,0001\n李小華,研發部,0002'
  const mixed = parsePeople(raw, rosterBeforeImport(people, [], 'keep').base)
  assert.deepEqual([mixed.added, mixed.conflicts.length], [0, 2], '不移除時會被當成「工號相同但姓名不同」')
  const clean = parsePeople(raw, rosterBeforeImport(people, [], 'samples').base)
  assert.deepEqual([clean.added, clean.conflicts.length], [2, 0])
})

beforeEach(() => {
  s().resetAll()
  s().applyRemote({ people: [...defaultPeople(), real, winner], records: [win('r1', winner)], voided: [] })
})

test('store：一次移除多人，已有中獎記錄的人不移除，回傳實際移除的人數', () => {
  assert.equal(s().removePeople(['A1', 'A2', '0001', '不存在']), 2)
  assert.ok(!ids(s().people).includes('A1') && !ids(s().people).includes('0001'))
  assert.ok(ids(s().people).includes('A2'))
  assert.equal(s().people.length, 12)
  const before = s().people
  assert.equal(s().removePeople(['不存在']), 0)
  assert.equal(s().people, before, '沒有人被移除時名單不變')
})

test('store：移除示範資料後匯入正式名單，名單裡只剩正式的人與已中獎的人', () => {
  const state = s()
  const { base, removed } = rosterBeforeImport(state.people, state.records, 'samples')
  const parsed = parsePeople('張三,資訊部,0001\n李四,資訊部,0002', base)
  assert.deepEqual(state.swapPeople(ids(removed), parsed.people), { removed: removed.length, added: 2 })
  assert.deepEqual(ids(s().people), ['A1', 'A2', '0001', '0002'])
  assert.deepEqual(s().people.slice(2).map((p) => p.name), ['張三', '李四'])
})


test('store：換掉名單是一次變動，已中獎的人留著，工號重複的不重複加入', () => {
  const before = s().people
  assert.deepEqual(s().swapPeople([], []), { removed: 0, added: 0 })
  assert.equal(s().people, before, '沒有變動時名單不變')
  assert.deepEqual(s().swapPeople(ids(s().people), [{ id: 'A2', name: '重複的人', dept: '' }, { id: 'N1', name: '新人', dept: '資訊部' }]), { removed: 13, added: 1 }, '14 人裡只有得主留下')
  assert.deepEqual(s().people.map((p) => p.name), ['李小華', '新人'])
})

test('這份名單一個人都沒匯進來時，不移除原本的人', () => {
  const removed = [real, winner]
  assert.deepEqual(leavingAfterImport(removed, { added: 0, merged: 0 }), [])
  assert.deepEqual(leavingAfterImport(removed, { added: 1, merged: 0 }), removed)
  assert.deepEqual(leavingAfterImport(removed, { added: 0, merged: 2 }), removed)
})
