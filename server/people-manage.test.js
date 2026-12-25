/**
 * 名單管理：匯入的分區名稱只差在大小寫或全半形時要併到同一個分區；
 * 人員資料打錯了可以直接改；一次移除多人時已中獎的人要留著。
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test, { beforeEach } from 'node:test'
import { build } from 'esbuild'
import { parsePeople } from '../src/lib/csv.ts'
import { editPerson, mergeEdit, relayBlocksIdChange } from '../src/lib/roster.ts'

const out = await build({
  entryPoints: [path.resolve(import.meta.dirname, '../src/store/useStore.ts')],
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { useStore } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)
const s = () => useStore.getState()

const zonesByName = (result) => Object.fromEntries(result.people.map((p) => [p.name, p.zones ?? []]))

test('匯入的分區名稱只差大小寫或全半形：併到已經有的分區，不會多出一個', () => {
  const res = parsePeople('姓名,工號,分區\n王一,1,vip\n李二,2,ＶＩＰ、資深\n張三,3,Vip', [], { knownZones: ['VIP', '資深'] })
  assert.deepEqual(zonesByName(res), { 王一: ['VIP'], 李二: ['VIP', '資深'], 張三: ['VIP'] })
})

test('檔案裡同一個分區寫法不一致：以第一次出現的寫法為準；名單裡的人已經用到的分區也算', () => {
  const file = parsePeople('姓名,工號,分區\n王一,1,Gold\n李二,2,gold\n張三,3,GOLD、gold', [])
  assert.deepEqual(zonesByName(file), { 王一: ['Gold'], 李二: ['Gold'], 張三: ['Gold'] })

  const existing = [{ id: '9', name: '舊人', dept: '', zones: ['Senior'] }]
  const merged = parsePeople('姓名,工號,分區\n王一,1,senior\n舊人,9,SENIOR', existing)
  assert.deepEqual(zonesByName(merged), { 王一: ['Senior'] })
  assert.equal(merged.zones.size, 0, '舊人的分區沒有變，不會多出一個 SENIOR')
})

const roster = { hasId: true, hasDept: true }
const people = [
  { id: '001', name: '王小明', dept: '研發部', zones: ['資深'] },
  { id: '002', name: '李小華', dept: '市場部' },
  { id: '003', name: '陳大同', dept: '市場部' },
]

test('修改人員：姓名、部門、工號都可以改，分區不受影響', () => {
  const res = editPerson(people[0], { name: ' 王曉明 ', dept: '設計部', id: '0010' }, people, roster)
  assert.deepEqual(res, { ok: true, person: { id: '0010', name: '王曉明', dept: '設計部', zones: ['資深'] } })
  // 工號留白：沿用原本的
  assert.equal(editPerson(people[1], { name: '李小華', dept: '', id: '' }, people, roster).person.id, '002')
})

test('修改人員：姓名空白、工號和別人重複時擋下並說明', () => {
  assert.match(editPerson(people[0], { name: '  ', dept: '', id: '001' }, people, roster).reason, /姓名/)
  assert.match(editPerson(people[0], { name: '王小明', dept: '研發部', id: '002' }, people, roster).reason, /002.*李小華/)
  // 工號只差前面的 0、姓名又相同，其實是同一個人
  assert.match(editPerson(people[0], { name: '李小華', dept: '研發部', id: '2' }, people, roster).reason, /已經有.*李小華/)
})

test('修改人員：已有中獎記錄的人工號不能改，姓名與部門可以', () => {
  const locked = editPerson(people[0], { name: '王小明', dept: '研發部', id: '009' }, people, roster, true)
  assert.equal(locked.ok, false)
  assert.match(locked.reason, /中獎記錄.*工號/)
  assert.equal(editPerson(people[0], { name: '王曉明', dept: '設計部', id: '001' }, people, roster, true).ok, true)
})

test('名單沒有工號欄：改成和別人同名（同部門）時擋下；沒有部門欄時原本的部門留著', () => {
  const noId = { hasId: false, hasDept: true }
  assert.match(editPerson(people[1], { name: '陳大同', dept: '市場部' }, people, noId).reason, /已經有.*陳大同/)
  assert.equal(editPerson(people[1], { name: '陳大同', dept: '研發部' }, people, noId).ok, true, '部門不同就是不同的人')
  assert.equal(editPerson(people[1], { name: '李小華', dept: '市場部', id: '999' }, people, noId).person.id, '002', '沒有工號欄時不改工號')

  const nameOnly = { hasId: false, hasDept: false }
  assert.deepEqual(editPerson(people[0], { name: '王曉明', dept: '亂填' }, people, nameOnly).person, { id: '001', name: '王曉明', dept: '研發部', zones: ['資深'] })
  // 原本就同名的兩個人，改其中一位別的資料不會被擋
  const twins = [{ id: 'a', name: '林志明', dept: '甲' }, { id: 'b', name: '林志明', dept: '乙' }]
  assert.equal(editPerson(twins[0], { name: '林志明' }, twins, nameOnly).ok, true)
})

const win = (id, person, prizeId = 'p') => ({ id, person, prizeId, prizeName: '普獎', gift: '禮物', round: id, time: '2026-01-01T12:00:00.000Z' })

beforeEach(() => {
  s().resetAll()
  s().applyRemote({ people, prizes: [{ id: 'p', name: '普獎', gift: '禮物', total: 5, maxDraw: 5 }], records: [win('r1', people[2])], voided: [], roster: { hasId: true, hasDept: true, zones: ['資深'] } })
})

test('名單頁修改人員：存進名單；有中獎記錄的人不能改工號；找不到人時說明', () => {
  assert.equal(s().updatePerson('001', { name: '王曉明', dept: '設計部', id: '0010' }).ok, true)
  assert.deepEqual(s().people[0], { id: '0010', name: '王曉明', dept: '設計部', zones: ['資深'] })
  assert.match(s().updatePerson('003', { name: '陳大同', dept: '市場部', id: '300' }).reason, /中獎記錄/)
  assert.equal(s().updatePerson('003', { name: '陳大桐', dept: '市場部', id: '003' }).ok, true)
  assert.equal(s().people[2].name, '陳大桐')
  assert.match(s().updatePerson('nobody', { name: '某人' }).reason, /找不到/)
})

test('一次移除多人：已中獎的人留著，回報實際移除幾位', () => {
  assert.equal(s().removePeople(['001', '002', '003']), 2)
  assert.deepEqual(s().people.map((p) => p.id), ['003'])
})

test('改工號前：有接力抽獎的場次（照工號排隊）就不能改；連不到服務時也先不改', () => {
  assert.equal(relayBlocksIdChange([]), null)
  const blocked = relayBlocksIdChange([{ title: '加碼接力' }, { title: '臨時接力' }])
  assert.match(blocked, /加碼接力、臨時接力.*工號/)
  // 抽完的場次也會擋（還能接著抽），所以不能叫人「等場次結束」：要說清楚是去清除進度
  assert.match(blocked, /清除.*進度/)
  assert.doesNotMatch(blocked, /等這些場次結束/)
  assert.match(relayBlocksIdChange(null), /連不到/)
})

test('修改視窗開著的期間別的視窗改了同一個人：只送出自己改過的欄位，不把別人剛改的蓋回去', () => {
  const opened = { id: '001', name: '王小明', dept: '研發部' }
  const now = { id: '001', name: '王小明', dept: '設計部' } // 別的視窗剛把部門改對
  assert.deepEqual(mergeEdit(opened, { name: '王曉明', dept: '研發部', id: '001' }, now), { name: '王曉明', dept: '設計部', id: '001' })
  assert.deepEqual(mergeEdit(opened, { name: '王小明', dept: '研發部', id: '0010' }, now), { name: '王小明', dept: '設計部', id: '0010' })
  assert.deepEqual(mergeEdit(opened, { name: '王小明', dept: '', id: '001' }, now), { name: '王小明', dept: '', id: '001' }, '自己清空的欄位照自己的')
})
