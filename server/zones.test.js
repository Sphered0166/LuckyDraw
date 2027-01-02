import assert from 'node:assert/strict'
import path from 'node:path'
import test, { beforeEach } from 'node:test'
import { build } from 'esbuild'
import { parsePeople } from '../src/lib/csv.ts'
import { editZones, eligiblePeople, listZones, normalizePrizeZones, suspectedDuplicates, togglePrizeZone } from '../src/lib/zones.ts'

// store 內部的 import 沒有副檔名，Node 不能直接載入，先打包成單一模組
const out = await build({
  entryPoints: [path.resolve(import.meta.dirname, '../src/store/useStore.ts')],
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { useStore, drawPool, autoBatchFor } = await import(
  `data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`
)

const person = (id, zone) => ({ id, name: `員工${id}`, dept: '業務部', ...(zone ? { zones: zone.split('+') } : {}) })
const people = [person('1', '資深'), person('2', '資深'), person('3', '新人'), person('4', '新人'), person('5')]
const big = { id: 'big', name: '特等獎', gift: '汽車', total: 3, maxDraw: 3, zones: ['資深'] }
const small = { id: 'small', name: '普獎', gift: '禮盒', total: 5, maxDraw: 5 }
const ids = (list) => list.map((p) => p.id).join('')
const win = (id, prizeId) => ({ id: `r${id}`, person: person(id), prizeId, prizeName: '', gift: '', round: 'x', time: '' })

beforeEach(() => useStore.setState({ people, prizes: [big, small], records: [], selectedPrizeId: 'big', batch: 1 }))

test('抽獎池只包含獎項開放的分區；沒限定的獎項維持所有人', () => {
  const s = useStore.getState()
  assert.equal(ids(drawPool(s, big)), '12')
  assert.equal(ids(drawPool(s, small)), '12345')
  assert.equal(ids(drawPool(s, { ...big, zones: ['新人', ''] })), '345', '空字串代表未分區')
  assert.equal(ids(drawPool(s, { ...big, zones: ['不存在'] })), '', '沒有符合的人時不可退回所有人')
})

test('分區限制與中獎次數同時生效，自動人數跟著可抽人數', () => {
  useStore.setState({ records: [win('1', 'small')] })
  assert.equal(ids(drawPool(useStore.getState(), big)), '2')
  assert.equal(autoBatchFor(useStore.getState(), 'big'), 1)
  useStore.setState({ records: [] })
  assert.equal(autoBatchFor(useStore.getState(), 'big'), 2, '名額 3 但只有 2 人有資格')
})

test('修改分區立即影響抽獎池；儲存獎項不會弄丟分區設定', () => {
  const s = useStore.getState()
  s.syncBatchToPrize() // 從「沒有手動調過」開始，本輪人數才會跟著可抽人數
  assert.equal(s.setPeopleZones(new Map([['3', [' 資深 ', '資深']], ['1', ['資深']], ['不存在', ['資深']]])), 1)
  assert.equal(ids(drawPool(useStore.getState(), big)), '123')
  assert.equal(useStore.getState().batch, 3)
  assert.equal(s.setPeopleZones(new Map([['1', []]])), 1)
  assert.equal('zones' in useStore.getState().people[0], false)

  assert.equal(s.savePrizes(useStore.getState().prizes.map((p) => ({ ...p, gift: '改名' }))).ok, true)
  assert.deepEqual(useStore.getState().prizes[0].zones, ['資深'])
  s.setPrizeZones('big', undefined)
  assert.equal('zones' in useStore.getState().prizes[0], false)
  assert.equal(drawPool(useStore.getState(), useStore.getState().prizes[0]).length, 5)

  s.applyRemote({ prizes: [{ ...big, zones: ['新人', '新人', 5] }, { ...small, zones: '壞資料' }] })
  assert.deepEqual(useStore.getState().prizes.map((p) => p.zones), [['新人'], undefined])
})

test('勾選分區：全勾回到所有人，不允許全部取消', () => {
  const all = ['資深', '新人', '']
  assert.deepEqual(togglePrizeZone({}, '新人', all), ['資深', ''])
  assert.equal(togglePrizeZone({ zones: ['資深', ''] }, '新人', all), undefined)
  assert.equal(togglePrizeZone({ zones: ['資深'] }, '資深', all), null)
  assert.equal(normalizePrizeZones([]), undefined)
  assert.deepEqual(listZones(people, [{ zones: ['貴賓'] }]), ['資深', '新人', '貴賓', ''])
  assert.equal(eligiblePeople(people, {}).length, 5)
})

test('同時屬於多個分區：合併後只算一人，次數上限跨分區合計', () => {
  const all = person('9', '資深+新人+主管')
  const crowd = [...people, all]
  const zoned = ['資深', '新人', '主管'].map((z, i) => ({ id: `z${i}`, name: `獎${i}`, gift: '禮', total: 9, maxDraw: 9, zones: [z] }))
  assert.equal(ids(eligiblePeople(crowd, { zones: ['資深', '新人', '主管', ''] })), '123459', '多分區合併後不重複')
  assert.equal(ids(eligiblePeople(crowd, {})), '123459', '不分區')

  const play = (maxWins) => {
    const records = []
    for (const prize of zoned) {
      const pool = drawPool({ people: crowd, prizes: zoned, records, draw: { maxWinsPerPerson: maxWins } }, prize)
      assert.equal(new Set(pool).size, pool.length)
      pool.forEach((p) => records.push(win(p.id, prize.id))) // 每輪都把整池抽光，製造最極端的情況
    }
    return records.filter((r) => r.person.id === '9').length
  }
  assert.equal(play(1), 1, '每人一次時，屬於所有分區也只能中一次')
  assert.equal(play(2), 2)
  assert.equal(play(99), 3, '上限大於輪數時確實可能全中，介面需提醒')
})

test('分區編輯：加入、只屬於、移出', () => {
  const p = person('1', '資深+主管')
  assert.deepEqual(editZones(p, '新人', 'add'), ['資深', '主管', '新人'])
  assert.deepEqual(editZones(p, '主管', 'add'), ['資深', '主管'])
  assert.deepEqual(editZones(p, '新人', 'only'), ['新人'])
  assert.deepEqual(editZones(p, '', 'only'), [])
  assert.deepEqual(editZones(p, '資深', 'remove'), ['主管'])
})

test('匯入：分批匯入各分區名單，同一人合併成一筆', () => {
  let list = []
  const load = (text, options) => {
    const r = parsePeople(text, list, options)
    list = [...list.map((p) => (r.zones.has(p.id) ? { ...p, zones: r.zones.get(p.id) } : p)), ...r.people]
    return r
  }
  load('姓名,部門,工號\n陳一,業務部,001\n林二,研發部,A02', { zone: '資深' })
  // Excel 去掉前導 0、全形工號、小寫、姓名多空白，都要認得是同一人
  const second = load('姓名,部門,工號\n陳 一,業務部,1\n林二,研發部,ａ０２\n王三,行政部,003', { zone: '主管' })
  assert.deepEqual([second.added, second.merged, second.zones.size], [1, 2, 2])
  assert.deepEqual(list.map((p) => [p.id, p.zones]), [['001', ['資深', '主管']], ['A02', ['資深', '主管']], ['003', ['主管']]])

  // 不分區：只去重複，不動原有分區
  const none = load('姓名,部門,工號\n陳一,業務部,001\n趙四,業務部,004')
  assert.deepEqual([none.added, none.merged, none.zones.size], [1, 1, 0])
  assert.equal('zones' in list[3], false)

  // 取代：升遷後不再屬於原分區
  load('姓名,工號\n王三,003', { zone: '資深', replaceZones: true })
  assert.deepEqual(list[2].zones, ['資深'])
})

test('匯入：沒有工號時以姓名加部門判斷；無法判斷的列出來而不是亂猜', () => {
  const r = parsePeople('陳一,業務部\n陳一,業務部\n陳一,研發部\n王五\n王五', [])
  assert.deepEqual([r.added, r.merged], [3, 2])

  const twins = [{ id: '1', name: '陳一', dept: '業務部' }, { id: '2', name: '陳一', dept: '業務部' }]
  const vague = parsePeople('陳一,業務部', twins, { zone: '資深' })
  assert.deepEqual([vague.added, vague.zones.size, vague.ambiguous], [0, 0, ['陳一（業務部）']])
  const clash = parsePeople('李四,業務部,1', twins, { zone: '資深' })
  assert.deepEqual([clash.added, clash.zones.size, clash.conflicts], [0, 0, ['1 陳一／李四']])
  assert.deepEqual([...suspectedDuplicates([...twins, { id: '3', name: '陳一', dept: '研發部' }])], ['1', '2'])
})

test('匯入：分區欄可寫多個，同檔案內同一人的分區累加', () => {
  const r = parsePeople('工號,姓名,分區\n001,陳一,資深、主管\n002,林二,\n001,陳一,講者', [])
  assert.deepEqual(r.people, [{ id: '001', name: '陳一', dept: '', zones: ['資深', '主管', '講者'] }, { id: '002', name: '林二', dept: '' }])
  assert.equal(r.merged, 1)
})

test('匯入：沒有表頭時不把第四欄當分區', () => {
  const existing = [{ id: '001', name: '陳一', dept: '業務部', zones: ['資深'] }]
  const r = parsePeople('陳一,業務部,001\n林二,研發部,002,0912345678', existing)
  assert.deepEqual([r.zones.size, r.merged], [0, 1])
  assert.deepEqual(r.people, [{ id: '002', name: '林二', dept: '研發部' }])
})
