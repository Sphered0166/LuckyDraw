import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { eligiblePeople } from '../src/lib/zones.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-relay-'))
process.env.LUCKY_NIGHT_DATA_DIR = dir
const { startServer } = await import('./index.js')
const { relayAction, relayView, relayViewFresh, shelveFinishedRelay } = await import('./relay.js')
const { readAll, writeSections } = await import('./store.js')

let server, base
before(async () => {
  const started = await startServer({ port: 0, host: '127.0.0.1' })
  server = started.server
  base = `http://127.0.0.1:${started.port}`
})
after(() => {
  server.closeAllConnections()
  server.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const crew = (n, extra = () => ({})) => Array.from({ length: n }, (_, i) => ({ id: `E${i}`, name: `員工${i}`, dept: '部', ...extra(i) }))
const one = (id, total, extra) => ({ id, name: id, gift: `${id}禮`, total, maxDraw: total, ...extra })
function setup({ people, prizes, draw = {}, records = [] }) {
  const { settings } = readAll()
  writeSections({ people, prizes, records, settings: { draw: { ...settings.draw, maxWinsPerPerson: 1, autoStopSeconds: 0, ...draw } } })
  if (relayView().session) relayAction({ action: 'end' })
  for (const { id } of relayView().sessions) relayAction({ action: 'discard', id })
}
const act = (action, extra) => relayAction({ action, expect: relayView().version, ...extra })
const press = () => act('press').session
/** 一直按到結束，回傳出場順序 */
function playAll(limit = 5000) {
  for (let i = 0; i < limit; i++) if (press().step === 'finished') return
  assert.fail('沒有結束')
}
const winners = () => readAll().records.map((r) => r.person.id)

test('接力：抽人、本人抽獎品、換下一位；人與獎品都不重複，直到獎品抽完', () => {
  setup({
    people: crew(10),
    prizes: [one('A', 2), { ...one('多', 4), giftItems: [{ id: 'g1', name: '杯', qty: 3 }, { id: 'g2', name: '傘', qty: 1 }] }],
  })
  let s = act('start', { order: 'relay', zone: null, prizeIds: ['A', '多'] }).session
  assert.deepEqual([s.step, s.peopleLeft, s.giftsLeft], ['person', 10, 6])
  assert.equal(press().step, 'rolling-person')
  s = press()
  assert.equal(s.step, 'gift')
  const first = s.current
  assert.equal(readAll().records.length, 0, '抽到人還沒抽獎品，不能有記錄')
  s = press()
  assert.equal(s.step, 'rolling-gift')
  s = press()
  assert.equal(s.step, 'result')
  assert.deepEqual([s.history[0].person.id, s.done, s.peopleLeft, s.giftsLeft], [first.id, 1, 9, 5])
  playAll()
  const { records } = readAll()
  assert.equal(records.length, 6)
  assert.equal(new Set(winners()).size, 6)
  assert.equal(new Set(records.map((r) => r.round)).size, 6)
  assert.deepEqual(records.map((r) => r.gift).sort(), ['A禮', 'A禮', '傘', '杯', '杯', '杯'].sort())
  assert.ok(records.every((r) => (r.prizeId === '多') === Boolean(r.giftId)))
})

test('照名單順序：不抽人，依名單一位一位來；人先用完也會結束', () => {
  setup({ people: crew(4), prizes: [one('A', 9)] })
  const s = act('start', { order: 'list', zone: null, prizeIds: ['A'] }).session
  assert.deepEqual(s.upcoming.map((p) => p.id), ['E0', 'E1', 'E2', 'E3'])
  playAll()
  assert.deepEqual(winners(), ['E0', 'E1', 'E2', 'E3'])
})

test('第一抽隨機排好整份順序，之後完全照這個順序', () => {
  setup({ people: crew(30), prizes: [one('A', 30)] })
  act('start', { order: 'shuffle', zone: null, prizeIds: ['A'] })
  assert.equal(press().step, 'rolling-person')
  const s = press()
  assert.equal(s.step, 'order')
  const order = s.upcoming.map((p) => p.id)
  assert.deepEqual([...order].sort(), crew(30).map((p) => p.id).sort())
  assert.notDeepEqual(order, crew(30).map((p) => p.id))
  playAll()
  assert.deepEqual(winners(), order)
})

test('分區：只有該分區的人會出場，也只抽得到開放給他的獎項；多分區的人只出場一次', () => {
  const people = crew(12, (i) => ({ zones: i < 4 ? ['資深'] : i < 6 ? ['資深', '主管'] : i < 11 ? ['新人'] : [] }))
  const prizes = [one('大', 3, { zones: ['主管'] }), one('小', 9)]
  setup({ people, prizes })
  act('start', { order: 'relay', zone: '資深', prizeIds: ['大', '小'] })
  playAll()
  const { records } = readAll()
  assert.deepEqual(winners().sort(), ['E0', 'E1', 'E2', 'E3', 'E4', 'E5'])
  for (const r of records) assert.ok(eligiblePeople([r.person], prizes.find((p) => p.id === r.prizeId)).length)
  // 獨立設定頁的試算與實際可出場人數一致
  setup({ people, prizes })
  assert.deepEqual(relayAction({ action: 'preview', zone: '', prizeIds: ['大'] }), { members: 1, people: 0, gifts: 3 })
  assert.deepEqual(relayAction({ action: 'preview', zone: null, prizeIds: ['小'] }), { members: 12, people: 12, gifts: 9 })
})

test('跳過：不留中獎記錄、本場不再抽到；放回後排到最後', () => {
  setup({ people: crew(3), prizes: [one('A', 3)] })
  act('start', { order: 'list', zone: null, prizeIds: ['A'] })
  assert.equal(press().current.id, 'E0')
  assert.equal(act('skip').session.current.id, 'E1')
  assert.equal(readAll().records.length, 0)
  press(); press()
  assert.deepEqual(act('recall', { personId: 'E0' }).session.upcoming.map((p) => p.id), ['E2', 'E0'])
  playAll()
  assert.deepEqual(winners(), ['E1', 'E2', 'E0'])

  setup({ people: crew(5), prizes: [one('A', 5)] })
  act('start', { order: 'relay', zone: null, prizeIds: ['A'] })
  press()
  const gone = press().current.id
  assert.equal(act('skip').session.step, 'person')
  playAll()
  assert.equal(winners().length, 4)
  assert.ok(!winners().includes(gone))
  // 結束後才回來，仍可補抽
  assert.equal(act('recall', { personId: gone }).session.step, 'person')
  playAll()
  assert.equal(winners().at(-1), gone)
})

test('分區改名：還沒抽完的場次用到時擋下；抽完的場次跟著換名，之後放回缺席的人仍抽得到', () => {
  setup({ people: crew(3, () => ({ zones: ['資深'] })), prizes: [one('A', 3)] })
  const steps = [{ id: 'z1', kind: 'relay', title: '資深場', relay: { order: 'list', zone: '資深', prizeIds: ['A'] } }]
  writeSections({ settings: { flow: { steps, activeStepId: 'z1', slideIndex: 0 } } })
  const rename = (from, to) => relayAction({ action: 'rename-zone', from, to })

  act('enter', { stepId: 'z1' })
  assert.equal(press().current.id, 'E0')
  act('skip') // E0 沒到
  assert.throws(() => rename('資深', '老鳥'), /「資深場」還沒抽完/, '進行中')
  act('pause')
  assert.throws(() => rename('資深', '老鳥'), /還沒抽完/, '暫停中')
  assert.deepEqual(relayView().sessions.map((s) => s.zone), ['資深'])

  act('enter', { stepId: 'z1' })
  playAll()
  assert.throws(() => rename('資深', '  '), /分區名稱/)
  assert.throws(() => rename('', '老鳥'), /分區名稱/)
  const version = relayView().version
  assert.equal(rename('別的', '老鳥').version, version, '沒有場次用到時不必存檔')
  assert.deepEqual(rename('資深', ' 老鳥 ').sessions.map((s) => [s.step, s.zone]), [['finished', '老鳥']])

  // 名單跟著改名之後，沒到的人回來了仍然抽得到
  writeSections({ people: readAll().people.map((p) => ({ ...p, zones: ['老鳥'] })) })
  act('recall', { personId: 'E0' })
  playAll()
  assert.equal(winners().at(-1), 'E0')
})

test('排好順序後有人已在別處中獎或被移出名單：輪到時略過', () => {
  setup({ people: crew(4), prizes: [one('A', 4), one('B', 1)] })
  act('start', { order: 'list', zone: null, prizeIds: ['A'] })
  const { people } = readAll()
  writeSections({
    people: people.filter((p) => p.id !== 'E2'),
    appendRecords: [{ id: 'x', person: people[0], prizeId: 'B', prizeName: 'B', gift: 'B', round: 'x', time: '' }],
  })
  playAll()
  assert.deepEqual(winners(), ['E0', 'E1', 'E3'])
  assert.deepEqual(relayView().session.skipped.map((s) => [s.id, s.reason]), [['E0', 'ineligible']])
})

test('等待上台時名額被改小：不會超抽，提示跳過', () => {
  setup({ people: crew(3), prizes: [one('A', 1)] })
  act('start', { order: 'list', zone: null, prizeIds: ['A'] })
  press()
  writeSections({ prizes: [] })
  assert.throws(press, /沒有可抽的獎品/)
  assert.equal(act('skip').session.step, 'finished')
})

test('獎品依剩餘份數給機會，不是照清單順序', () => {
  let tv = 0
  const rounds = 300
  setup({ people: crew(1), prizes: [] })
  const prizes = [{ ...one('P', 4), giftItems: [{ id: 'a', name: '禮券', qty: 3 }, { id: 'b', name: '電視', qty: 1 }] }]
  for (let i = 0; i < rounds; i++) {
    setup({ people: crew(1), prizes })
    act('start', { order: 'list', zone: null, prizeIds: ['P'] })
    press(); press()
    if (press().history[0].gift === '電視') tv++
  }
  // 期望 75，標準差約 7.5；容許 5 個標準差
  assert.ok(tv > 37 && tv < 113, `電視 ${tv}/${rounds}`)
})

test('斷電在寫入記錄之後、存進度之前：重按不會多抽', () => {
  setup({ people: crew(3), prizes: [one('A', 3)] })
  act('start', { order: 'list', zone: null, prizeIds: ['A'] })
  press(); press()
  const before = fs.readFileSync(path.join(dir, 'relay.json'))
  press()
  const [record] = readAll().records
  fs.writeFileSync(path.join(dir, 'relay.json'), before)
  const s = press()
  assert.equal(readAll().records.length, 1)
  assert.equal(s.history[0].person.id, record.person.id)
})

test('自動停止秒數沿用抽獎規則', async () => {
  setup({ people: crew(3), prizes: [one('A', 3)], draw: { autoStopSeconds: 1 } })
  act('start', { order: 'relay', zone: null, prizeIds: ['A'] })
  press()
  await new Promise((r) => setTimeout(r, 1300))
  assert.equal(relayView().session.step, 'gift')
})

test('API：多台裝置同時按只算一次；清空記錄會結束接力；已抽完的場次重開程式後清掉', async () => {
  setup({ people: crew(5), prizes: [one('A', 5)] })
  const post = async (body) => {
    const res = await fetch(`${base}/api/relay`, { method: 'POST', body: JSON.stringify(body) })
    return { status: res.status, ...(await res.json()) }
  }
  assert.equal((await post({ action: 'start', order: 'relay', zone: null, prizeIds: [] })).status, 400)
  let state = await post({ action: 'start', order: 'relay', zone: null, prizeIds: ['A'] })
  assert.equal((await post({ action: 'start', order: 'list', zone: null, prizeIds: ['A'] })).status, 409)
  for (let i = 0; i < 4; i++) {
    const all = await Promise.all(Array.from({ length: 8 }, () => post({ action: 'press', expect: state.version })))
    assert.equal(all.filter((r) => r.status === 200).length, 1)
    assert.ok(all.filter((r) => r.status === 409).every((r) => r.state.session))
    state = all.find((r) => r.status === 200)
  }
  assert.equal(readAll().records.length, 1)
  assert.equal(state.session.queue, undefined)
  await fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify({ records: [] }) })
  assert.equal((await (await fetch(`${base}/api/relay`)).json()).session, null)

  act('start', { order: 'list', zone: null, prizeIds: ['A'] })
  shelveFinishedRelay()
  assert.equal(relayView().session.step, 'order')
  playAll()
  shelveFinishedRelay()
  assert.equal(relayView().session, null)
})

test('流程裡的多場接力：中途離開保留進度，回來接著抽；各場記錄分得出來', async () => {
  const relay = (prizeIds, order = 'relay') => ({ order, zone: order === 'list' ? '乙' : '甲', prizeIds })
  setup({ people: crew(8, (i) => ({ zones: [i < 4 ? '甲' : '乙'] })), prizes: [one('A', 3), one('B', 3)] })
  const steps = [
    { id: 's1', kind: 'relay', title: '第一場', relay: relay(['A']) },
    { id: 's2', kind: 'relay', title: '第二場', relay: relay(['B'], 'list') },
    { id: 's3', kind: 'relay', title: '沒設定', relay: relay([]) },
    { id: 's4', kind: 'lottery', title: '一般', prizeId: 'A' },
  ]
  writeSections({ settings: { flow: { steps, activeStepId: 's1', slideIndex: 0 } } })

  assert.equal(act('enter', { stepId: 's1' }).session.title, '第一場')
  press()
  assert.throws(() => act('pause'), /先停止/)
  press(); press(); press() // 抽出第一位得主
  press()
  const waiting = press().current
  // 切到第二場：第一場原封不動收起來
  let v = act('enter', { stepId: 's2' })
  assert.deepEqual([v.session.title, v.session.done], ['第二場', 0])
  assert.deepEqual(v.sessions.map((s) => [s.stepId, s.step, s.done]), [['s1', 'gift', 1], ['s2', 'order', 0]])
  assert.deepEqual(v.sessions.map((s) => s.zone), ['甲', '乙'], '每一場都帶著分區：暫停中的場次用到的分區不能被改名或刪除')
  press(); press(); press()
  // 不能開始的環節不會打斷目前這場
  assert.throws(() => act('enter', { stepId: 's3' }), /「沒設定」無法開始/)
  assert.throws(() => act('enter', { stepId: 's4' }), /找不到/)
  assert.equal(relayView().session.stepId, 's2')
  // 離開去做一般抽獎或 PPT，再回到第一場：輪到的人不變
  assert.equal(act('pause').session, null)
  v = act('enter', { stepId: 's1' })
  assert.deepEqual([v.session.current, v.session.done], [waiting, 1])
  // 重複投放同一環節不會重來
  assert.equal(act('enter', { stepId: 's1' }).session.done, 1)

  // 抽到一半重開程式：停在原本的環節；一般環節則回到待機
  const restarted = await startServer({ port: 0, host: '127.0.0.1' })
  restarted.server.close()
  assert.equal(readAll().settings.flow.activeStepId, 's1')

  playAll()
  act('pause')
  assert.equal(act('enter', { stepId: 's1' }).session.step, 'finished', '抽完的場次回來只看結果')
  act('enter', { stepId: 's2' })
  // 提早結束：保留為已完成
  assert.equal(act('end').session, null)
  assert.deepEqual(relayView().sessions.map((s) => [s.stepId, s.step, s.done]), [['s1', 'finished', 3], ['s2', 'finished', 1]])
  const { records } = readAll()
  assert.deepEqual(records.filter((r) => r.relayTitle === '第一場').map((r) => r.gift), ['A禮', 'A禮', 'A禮'])
  assert.equal(new Set(records.map((r) => r.relayId)).size, 2)
  assert.equal(new Set(winners()).size, 4)

  // 清除進度後可重新開始，中獎記錄不變
  act('discard', { id: relayView().sessions[1].id })
  assert.equal(act('enter', { stepId: 's2' }).session.done, 0)
  assert.equal(readAll().records.length, 4)
  await fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify({ records: [] }) })
  assert.deepEqual([relayView().session, relayView().sessions], [null, []])
})

test('臨時場次：可暫停再繼續；抽完後不佔位置', () => {
  setup({ people: crew(4), prizes: [one('A', 2)] })
  const { session } = act('start', { order: 'list', zone: null, prizeIds: ['A'] })
  assert.match(session.title, /^臨時接力 \d\d:\d\d$/)
  press()
  act('pause')
  assert.equal(relayView().sessions.length, 1)
  assert.equal(act('resume', { id: session.id }).session.current.id, 'E0')
  playAll()
  act('pause')
  assert.deepEqual(relayView().sessions, [])
})

test('離開期間，等著上台的人在別處中了獎：回來時自動換下一位', () => {
  for (const order of ['relay', 'list']) {
    setup({ people: crew(3), prizes: [one('A', 3)] })
    const { id } = act('start', { order, zone: null, prizeIds: ['A'] }).session
    let s = press()
    while (s.step !== 'gift') s = press()
    const gone = s.current
    act('pause')
    const before = relayViewFresh().sessions[0]
    writeSections({ appendRecords: [{ id: 'x', person: gone, prizeId: 'Z', prizeName: 'Z', gift: 'Z', round: 'x', time: '' }] })
    assert.deepEqual([before.peopleLeft, before.giftsLeft], [2, 3])
    writeSections({ prizes: [one('A', 2)] })
    assert.equal(relayViewFresh().sessions[0].giftsLeft, 2, '提醒用的數字要反映暫停期間的變化')
    writeSections({ prizes: [one('A', 3)] })
    s = act('resume', { id }).session
    assert.equal(s.step, order === 'relay' ? 'person' : 'gift')
    assert.notEqual(s.current?.id, gone.id)
    assert.deepEqual(s.skipped.map((p) => [p.id, p.reason]), [[gone.id, 'ineligible']])
    playAll()
    assert.equal(new Set(winners()).size, 3)
  }
})
