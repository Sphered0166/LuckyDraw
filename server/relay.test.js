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


const late = { id: 'L1', name: '晚到的人', dept: '部' }

test('排好順序之後才加進名單的人：排到最後，不會輪不到', () => {
  for (const order of ['list', 'shuffle']) {
    setup({ people: crew(2), prizes: [one('A', 5)] })
    act('start', { order, zone: null, prizeIds: ['A'] })
    let s = press()
    while (s.step !== 'result') s = press() // 第一位抽完
    writeSections({ people: [...readAll().people, late] })
    playAll()
    assert.equal(winners().length, 3, order)
    assert.equal(winners().at(-1), 'L1', order)
  }
})

test('排好順序後名單整份重新匯入、編號都換了：照新名單接著抽，不會直接結束', () => {
  setup({ people: crew(3), prizes: [one('A', 5)] })
  act('start', { order: 'list', zone: null, prizeIds: ['A'] })
  press(); press(); press() // E0 中獎
  const [first] = readAll().people
  writeSections({ people: [first, { id: 'N1', name: '員工1', dept: '部' }, { id: 'N2', name: '員工2', dept: '部' }] })
  playAll()
  assert.deepEqual(winners(), ['E0', 'N1', 'N2'])
  assert.deepEqual(relayView().session.skipped, [], '已經不在名單上的舊編號不列為跳過')
})

test('輪到時已無資格而被略過的人：資格恢復後可以放回；還是沒有資格時說明原因', () => {
  setup({ people: crew(3), prizes: [one('A', 3), one('B', 1)] })
  act('start', { order: 'list', zone: null, prizeIds: ['A'] })
  const { people, settings } = readAll()
  writeSections({ appendRecords: [{ id: 'x', person: people[0], prizeId: 'B', prizeName: 'B', gift: 'B', round: 'x', time: '' }] })
  assert.equal(press().current.id, 'E1', 'E0 已在別處中獎，輪到時略過')
  assert.deepEqual(relayView().session.skipped.map((s) => [s.id, s.reason]), [['E0', 'ineligible']])
  assert.throws(() => act('recall', { personId: 'E0' }), /員工0.*資格/)
  assert.equal(relayView().session.skipped.length, 1, '沒放回成功，仍在跳過名單')

  writeSections({ settings: { draw: { ...settings.draw, maxWinsPerPerson: 2 } } }) // 放寬成每人可中 2 次
  assert.deepEqual(act('recall', { personId: 'E0' }).session.upcoming.map((p) => p.id), ['E2', 'E0'])
  playAll()
  assert.deepEqual(winners(), ['E0', 'E1', 'E2', 'E0'])
})

test('抽完的場次：補了獎品或加了人之後可以接著抽；沒得抽時說明原因', () => {
  setup({ people: crew(4), prizes: [one('A', 2)] })
  act('start', { order: 'relay', zone: null, prizeIds: ['A'] })
  assert.throws(() => act('continue'), /還沒抽完/)
  playAll()
  assert.equal(winners().length, 2)
  assert.throws(() => act('continue'), /獎品/)
  writeSections({ prizes: [one('A', 3)] })
  let s = act('continue').session
  assert.deepEqual([s.step, s.peopleLeft, s.giftsLeft, s.done], ['person', 2, 1, 2])
  playAll()
  assert.equal(new Set(winners()).size, 3)

  setup({ people: crew(2), prizes: [one('A', 5)] })
  act('start', { order: 'list', zone: null, prizeIds: ['A'] })
  playAll()
  assert.throws(() => act('continue'), /沒有.*人/)
  writeSections({ people: [...readAll().people, late] })
  s = act('continue').session
  assert.deepEqual([s.step, s.upcoming.map((p) => p.id)], ['order', ['L1']])
  playAll()
  assert.deepEqual(winners(), ['E0', 'E1', 'L1'])
})

test('提早結束的場次可以接著抽，從原本的下一位開始', () => {
  setup({ people: crew(3), prizes: [one('A', 3)] })
  const post = (stepId) => relayAction({ action: 'enter', stepId, expect: relayView().version })
  const { settings } = readAll()
  writeSections({ settings: { flow: { ...settings.flow, activeStepId: null, slideIndex: 0, steps: [{ id: 'r1', kind: 'relay', title: '加碼', slideAssetIds: [], prizeId: null, relay: { order: 'list', zone: null, prizeIds: ['A'] } }] } } })
  try {
    post('r1')
    press(); press(); press() // E0 中獎
    act('end')
    assert.equal(relayView().session, null)
    const [ended] = relayViewFresh().sessions
    assert.deepEqual([ended.step, ended.peopleLeft, ended.giftsLeft], ['finished', 2, 2])
    assert.equal(post('r1').session.step, 'finished')
    assert.deepEqual(act('continue').session.upcoming.map((p) => p.id), ['E1', 'E2'])
    playAll()
    assert.deepEqual(winners(), ['E0', 'E1', 'E2'])
  } finally {
    writeSections({ settings: { flow: settings.flow } })
  }
})

test('API：名單或獎項在別處改了，場次的人數、獎品數與順序跟著更新；滾動中不動版本號', async () => {
  setup({ people: crew(3), prizes: [one('A', 2)] })
  const post = async (body) => {
    const res = await fetch(`${base}/api/relay`, { method: 'POST', body: JSON.stringify(body) })
    return { status: res.status, ...(await res.json()) }
  }
  const patch = (body) => fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify(body) })
  let state = await post({ action: 'start', order: 'list', zone: null, prizeIds: ['A'] })
  assert.deepEqual([state.session.peopleLeft, state.session.giftsLeft], [3, 2])

  await patch({ people: [...readAll().people, late], prizes: [one('A', 4)] })
  let fresh = relayView()
  assert.ok(fresh.version > state.version, '有變化：通知各裝置')
  assert.deepEqual([fresh.session.peopleLeft, fresh.session.giftsLeft, fresh.session.upcoming.at(-1).id], [4, 4, 'L1'])

  await patch({ people: readAll().people })
  await patch({ settings: { batch: 3 } })
  assert.equal(relayView().version, fresh.version, '沒有變化：不必通知')

  // 抽獎品滾動中改了名單：版本號不能變，否則時間到自動停止的那一下會對不上
  state = await post({ action: 'press', expect: fresh.version })
  state = await post({ action: 'press', expect: state.version })
  assert.equal(state.session.step, 'rolling-gift')
  await patch({ people: [...readAll().people, { id: 'L2', name: '更晚到的人', dept: '部' }] })
  assert.equal(relayView().version, state.version)
  state = await post({ action: 'press', expect: state.version })
  assert.deepEqual([state.status, state.session.step, state.session.peopleLeft], [200, 'result', 4])
})

test('API：匯入備份或恢復初始狀態時，用 reset 清掉所有場次（進行中與收起來的）', async () => {
  setup({ people: crew(4), prizes: [one('A', 4)] })
  const { settings } = readAll()
  writeSections({ settings: { flow: { ...settings.flow, activeStepId: null, slideIndex: 0, steps: [{ id: 'r1', kind: 'relay', title: '加碼', slideAssetIds: [], prizeId: null, relay: { order: 'list', zone: null, prizeIds: ['A'] } }] } } })
  try {
    relayAction({ action: 'enter', stepId: 'r1', expect: relayView().version })
    press(); press(); press()
    act('pause')
    act('start', { order: 'relay', zone: null, prizeIds: ['A'] })
    assert.deepEqual([Boolean(relayView().session), relayView().sessions.length], [true, 2])

    const res = await fetch(`${base}/api/relay`, { method: 'POST', body: JSON.stringify({ action: 'reset' }) })
    const state = await res.json()
    assert.deepEqual([res.status, state.session, state.sessions], [200, null, []])
    assert.equal(readAll().records.length, 1, '中獎記錄不受影響')
  } finally {
    writeSections({ settings: { flow: settings.flow } })
  }
})


const relayStep = (order, prizeIds) => ({ id: 'r1', kind: 'relay', title: '加碼', slideAssetIds: [], prizeId: null, relay: { order, zone: null, prizeIds } })
/** 在流程裡放一個接力環節再執行，結束後還原流程 */
async function withRelayStep(order, prizeIds, run) {
  const { settings } = readAll()
  writeSections({ settings: { flow: { ...settings.flow, activeStepId: null, slideIndex: 0, steps: [relayStep(order, prizeIds)] } } })
  try {
    await run(() => relayAction({ action: 'enter', stepId: 'r1', expect: relayView().version }))
  } finally {
    writeSections({ settings: { flow: settings.flow } })
  }
}

test('台上有人時提早結束：他排回最前面，收起來的人數是對的；接著抽時從他開始', async () => {
  setup({ people: crew(4), prizes: [one('A', 3)] })
  await withRelayStep('list', ['A'], (enter) => {
    enter()
    press(); press(); press() // E0 中獎
    assert.equal(press().current.id, 'E1', 'E1 上台，還沒抽')
    act('end')
    const [ended] = relayView().sessions
    assert.deepEqual([ended.step, ended.peopleLeft, ended.giftsLeft], ['finished', 3, 2], '不必另外重算就是對的')
    enter()
    assert.deepEqual(act('continue').session.upcoming.map((p) => p.id), ['E1', 'E2', 'E3'])
    playAll()
    assert.deepEqual(winners(), ['E0', 'E1', 'E2'], '只剩 2 份：原本輪到的 E1 拿得到')
  })
})

test('別場把人或獎品抽走了：收起來的場次人數跟著更新，不會顯示還能接著抽', async () => {
  setup({ people: crew(4), prizes: [one('A', 3)] })
  await withRelayStep('list', ['A'], (enter) => {
    enter()
    press(); press(); press()
    act('end')
    assert.deepEqual([relayView().sessions[0].peopleLeft, relayView().sessions[0].giftsLeft], [3, 2])
    act('start', { order: 'relay', zone: null, prizeIds: ['A'] }) // 臨時加一場，把剩下 2 份抽完
    playAll()
    const shelved = relayView().sessions.find((s) => s.stepId === 'r1')
    assert.deepEqual([shelved.peopleLeft, shelved.giftsLeft], [0, 0])
  })
})

test('作廢一般抽獎的記錄而多出獎品：抽完的接力場次知道又可以接著抽', async () => {
  const people = crew(4)
  setup({ people, prizes: [one('A', 2)], records: [{ id: 'g1', person: people[0], prizeId: 'A', prizeName: 'A', gift: 'A禮', round: 'g', time: '2026-01-01T12:00:00.000Z' }] })
  act('start', { order: 'relay', zone: null, prizeIds: ['A'] })
  playAll()
  let s = relayView().session
  assert.deepEqual([s.step, s.peopleLeft, s.giftsLeft], ['finished', 0, 0])
  const res = await fetch(`${base}/api/records/void`, { method: 'POST', body: JSON.stringify({ ids: ['g1'] }) })
  assert.equal(res.status, 200)
  s = relayView().session
  assert.deepEqual([s.step, s.peopleLeft, s.giftsLeft], ['finished', 3, 1], '還沒重新開啟，但人數與獎品數已更新')
  assert.equal(act('continue').session.step, 'person')
})

test('API：只有收起來的場次時改了抽獎規則（每人可中次數），人數也跟著更新', async () => {
  const people = crew(3)
  setup({ people, prizes: [one('A', 5), one('B', 1)], records: [{ id: 'g1', person: people[0], prizeId: 'B', prizeName: 'B', gift: 'B禮', round: 'g', time: '2026-01-01T12:00:00.000Z' }] })
  await withRelayStep('list', ['A'], async (enter) => {
    enter()
    playAll() // E1、E2 抽完；E0 已在別處中獎，不在這一場
    act('end')
    const before = relayView()
    assert.deepEqual([before.session, before.sessions[0].peopleLeft, before.sessions[0].giftsLeft], [null, 0, 3])
    const { settings } = readAll()
    await fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify({ settings: { draw: { ...settings.draw, maxWinsPerPerson: 2 } } }) })
    const after = relayView()
    assert.ok(after.version > before.version)
    assert.equal(after.sessions[0].peopleLeft, 1, 'E0 現在可以再中一次')
  })
})

test('API：只問上傳的檔案在不在，不傳回內容', async () => {
  const saved = await (await fetch(`${base}/api/assets?name=bg.png`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: Buffer.from('PNG-DATA') })).json()
  const has = await fetch(`${base}/api/assets/${saved.id}`, { method: 'HEAD' })
  assert.deepEqual([has.status, (await has.arrayBuffer()).byteLength], [200, 0])
  for (const id of ['00000000-0000-0000-0000-000000000000.png', '..', '.', 'people.json']) {
    assert.equal((await fetch(`${base}/api/assets/${encodeURIComponent(id)}`, { method: 'HEAD' })).status, 404, id)
  }
  await fetch(`${base}/api/assets/${saved.id}`, { method: 'DELETE' })
  assert.equal((await fetch(`${base}/api/assets/${saved.id}`, { method: 'HEAD' })).status, 404)
})

test('API：存檔內容不是物件時照樣回應，不會在回應之後出錯', async () => {
  const res = await fetch(`${base}/api/state`, { method: 'PATCH', body: '5' })
  assert.ok(res.status === 200 || res.status === 400)
  assert.equal((await fetch(`${base}/api/health`)).status, 200)
})


test('缺席被跳過的人後來在別處中了獎：放不回來並說明原因，仍留在跳過名單；抽完的場次也不會被重新打開', () => {
  setup({ people: crew(3), prizes: [one('A', 3), one('B', 1)] })
  act('start', { order: 'list', zone: null, prizeIds: ['A'] })
  assert.equal(press().current.id, 'E0')
  act('skip') // E0 不在場
  const { people } = readAll()
  writeSections({ appendRecords: [{ id: 'x', person: people[0], prizeId: 'B', prizeName: 'B', gift: 'B', round: 'x', time: '' }] })
  assert.throws(() => act('recall', { personId: 'E0' }), /員工0.*沒有資格/)
  assert.deepEqual(relayView().session.skipped.map((s) => s.id), ['E0'])

  playAll()
  assert.throws(() => act('recall', { personId: 'E0' }), /員工0.*沒有資格/)
  assert.equal(relayView().session.step, 'finished')
  assert.deepEqual(relayView().session.skipped.map((s) => s.id), ['E0'], '還在跳過名單上，資格恢復後仍可放回')
})

test('缺席被跳過的人回來時獎品已經抽完：放不回來，場次維持已抽完', () => {
  setup({ people: crew(3), prizes: [one('A', 2)] })
  act('start', { order: 'list', zone: null, prizeIds: ['A'] })
  press()
  act('skip') // E0 不在場
  playAll()
  assert.deepEqual(winners(), ['E1', 'E2'])
  assert.throws(() => act('recall', { personId: 'E0' }), /員工0.*沒有資格/)
  assert.equal(relayView().session.step, 'finished')
  assert.deepEqual(relayView().session.skipped.map((s) => s.id), ['E0'])
})


test('API：改了姓名、部門或獎項名稱之後，接力畫面上已抽出的人、台上的人、跳過的人都顯示新的內容', async () => {
  setup({ people: crew(4), prizes: [one('A', 3)] })
  const patch = (body) => fetch(`${base}/api/state`, { method: 'PATCH', body: JSON.stringify(body) })
  act('start', { order: 'list', zone: null, prizeIds: ['A'] })
  press() // 員工0 上台
  press()
  assert.equal(press().step, 'result')
  press() // 員工1 上台
  let s = act('skip').session // 員工1 不在場，換員工2
  assert.deepEqual([s.history[0].person.name, s.history[0].prizeName, s.skipped[0].name, s.current.name], ['員工0', 'A', '員工1', '員工2'])
  const before = relayView().version

  const renamed = readAll().people.map((p) => ({ ...p, name: p.name.replace('員工', '同仁'), dept: '新部門' }))
  await patch({ people: renamed, prizes: [{ ...one('A', 3), name: '特等獎' }] })
  const fresh = relayView()
  assert.ok(fresh.version > before, '畫面上的名字變了：通知各裝置')
  s = fresh.session
  assert.deepEqual(s.history[0], { person: { id: 'E0', name: '同仁0', dept: '新部門' }, prizeId: 'A', prizeName: '特等獎', gift: 'A禮' })
  assert.deepEqual(s.skipped, [{ id: 'E1', name: '同仁1', dept: '新部門', reason: 'absent' }])
  assert.deepEqual(s.current, { id: 'E2', name: '同仁2', dept: '新部門' })
  assert.deepEqual(fresh.sessions[0].current, s.current, '場次清單上輪到的人也是新的名字')
  assert.equal(readAll().records[0].person.name, '員工0', '中獎記錄檔保留抽出當下的內容')

  await patch({ people: readAll().people })
  assert.equal(relayView().version, fresh.version, '名字沒變：不必通知')

  // 已經不在名單上的人、已經刪掉的獎項：保留原本顯示的內容
  await patch({ people: readAll().people.filter((p) => p.id !== 'E0'), prizes: [] })
  s = relayView().session
  assert.deepEqual([s.history[0].person.name, s.history[0].prizeName], ['同仁0', '特等獎'])
})
