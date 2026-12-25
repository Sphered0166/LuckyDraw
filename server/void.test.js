/**
 * 作廢中獎記錄：得主不在場或誤按時，只作廢那幾筆，獎品名額退回、可以重抽。
 * 由執行本程式的電腦一次完成；作廢的記錄留在作廢清單備查。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test, { after, before, beforeEach } from 'node:test'
import { planVoid } from '../src/lib/voidPlan.ts'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-void-'))
process.env.LUCKY_NIGHT_DATA_DIR = dataDir
const { startServer } = await import('./index.js')
const { getRemoteState } = await import('./remote.js')
const readFile = (name) => JSON.parse(fs.readFileSync(path.join(dataDir, `${name}.json`), 'utf8'))
const ids = (name) => readFile(name).map((item) => item.id)

let server
let port
before(async () => {
  ({ server, port } = await startServer({ port: 0, host: '127.0.0.1' }))
  // 測試只監聽本機；帶 x-test-ip 的連線假裝來自區域網路
  server.prependListener('request', (req) => {
    const ip = req.headers['x-test-ip']
    if (ip) Object.defineProperty(req.socket, 'remoteAddress', { value: ip, configurable: true })
  })
})
after(() => {
  server.closeAllConnections()
  server.close()
  fs.rmSync(dataDir, { recursive: true, force: true })
})

/** ip 省略時代表電腦本機；手機一律帶配對碼 */
function client(ip) {
  return (method, target, body) =>
    new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1', port, method, path: target, agent: false,
        headers: ip ? { 'x-test-ip': ip, 'x-remote-token': getRemoteState().token } : {},
      }, (res) => {
        let text = ''
        res.on('data', (chunk) => { text += chunk })
        res.on('end', () => resolve({ status: res.statusCode, json: text.startsWith('{') ? JSON.parse(text) : null }))
      })
      req.on('error', reject)
      req.end(body === undefined ? undefined : JSON.stringify(body))
    })
}
const pc = client()
const phone = client('192.168.1.50')
const voidWins = (body, who = pc) => who('POST', '/api/records/void', body)
const relay = async (action, extra) => (await pc('POST', '/api/relay', { action, ...extra })).json

const people = Array.from({ length: 5 }, (_, i) => ({ id: `E${i + 1}`, name: `員工${i + 1}`, dept: '研發部' }))
const prizes = [
  { id: 'small', name: '三等獎', gift: '禮盒', total: 3, maxDraw: 3 },
  { id: 'multi', name: '加碼獎', gift: '加碼', total: 2, maxDraw: 2, giftItems: [{ id: 'g1', name: '保溫杯', qty: 1 }, { id: 'g2', name: '禮券', qty: 1 }] },
  { id: 'A', name: '接力獎', gift: '紅包', total: 2, maxDraw: 2 },
]
const flow = {
  prizesLoaded: true, activeStepId: null, slideIndex: 0,
  steps: [{ id: 'relay1', kind: 'relay', title: '接力', slideAssetIds: [], prizeId: null, relay: { order: 'list', zone: null, prizeIds: ['A'] } }],
}
const rec = (id, person, prizeId, round, extra = {}) => {
  const prize = prizes.find((p) => p.id === prizeId)
  return { id, person: people.find((p) => p.id === person), prizeId, prizeName: prize.name, gift: prize.gift, round, time: '2026-01-01T12:00:00.000Z', ...extra }
}
/** E1、E2 同一輪抽中三等獎，E3 抽中加碼獎的保溫杯 */
const records = [rec('r1', 'E1', 'small', 'roundA'), rec('r2', 'E2', 'small', 'roundA'), rec('r3', 'E3', 'multi', 'roundB', { gift: '保溫杯', giftId: 'g1' })]

async function reset(patch = {}) {
  const view = (await pc('GET', '/api/relay')).json
  if (view.session) await relay('end')
  for (const { id } of (await pc('GET', '/api/relay')).json.sessions) await relay('discard', { id })
  const draw = { ...readFile('settings').draw, maxWinsPerPerson: 1, autoStopSeconds: 0 }
  await pc('PATCH', '/api/state', { people, prizes, records, voided: [], settings: { flow, draw, selectedPrizeId: 'small', batch: 1 }, ...patch })
}
beforeEach(() => reset())

/** 接力一直按到指定的狀態 */
async function pressUntil(step) {
  for (let i = 0; i < 60; i++) {
    const view = await relay('press')
    if (view.session.step === step) return view.session
  }
  assert.fail(`接力沒有進到 ${step}`)
}

/* ---------------------------- 一般抽獎的記錄 ---------------------------- */

test('作廢一筆：只移除那一筆並留在作廢清單，名單不變', async () => {
  const res = await voidWins({ ids: ['r1'] })
  assert.equal(res.status, 200)
  assert.deepEqual(res.json.voided, ['r1'])
  assert.equal(res.json.removedPeople, 0)
  assert.deepEqual(ids('records'), ['r2', 'r3'])
  const [gone] = readFile('voided')
  assert.deepEqual([gone.id, gone.person.id, gone.prizeId], ['r1', 'E1', 'small'])
  assert.ok(!Number.isNaN(Date.parse(gone.voidedAt)), '記下作廢時間')
  assert.equal(readFile('people').length, 5)

  const state = (await pc('GET', '/api/state')).json
  assert.deepEqual(state.voided.map((r) => r.id), ['r1'], '各裝置讀得到作廢清單')
  assert.equal(state.rev, res.json.rev)
})

test('整輪一起作廢，例如誤按開始', async () => {
  const res = await voidWins({ ids: ['r1', 'r2'] })
  assert.deepEqual(res.json.voided, ['r1', 'r2'])
  assert.deepEqual(ids('records'), ['r3'])
  assert.deepEqual(ids('voided'), ['r1', 'r2'])
})

test('多種獎品：作廢後那一份獎品回到可抽', async () => {
  const left = async () => (await relay('preview', { order: 'list', zone: null, prizeIds: ['multi'] })).gifts
  assert.equal(await left(), 1)
  await voidWins({ ids: ['r3'] })
  assert.equal(await left(), 2)
})

test('作廢後，畫面較舊的視窗重送同一筆記錄不會把它加回來', async () => {
  await voidWins({ ids: ['r1'] })
  await pc('PATCH', '/api/state', { appendRecords: [records[0]] })
  assert.deepEqual(ids('records'), ['r2', 'r3'], '同一輪還有別人時')

  await voidWins({ ids: ['r2'] })
  await pc('PATCH', '/api/state', { appendRecords: [records[0], records[1]] })
  assert.deepEqual(ids('records'), ['r3'], '整輪都作廢之後')
})

test('移出名單：只移出沒有其他中獎記錄的人', async () => {
  const draw = { ...readFile('settings').draw, maxWinsPerPerson: 2 }
  await reset({ records: [...records, rec('r4', 'E1', 'multi', 'roundC', { gift: '禮券', giftId: 'g2' })], settings: { flow, draw } })
  const res = await voidWins({ ids: ['r1', 'r2'], removePeople: true })
  assert.equal(res.json.removedPeople, 1)
  assert.deepEqual(ids('people'), ['E1', 'E3', 'E4', 'E5'], 'E1 還是加碼獎的得主，留在名單')
  const voided = readFile('voided')
  assert.deepEqual(voided.map((r) => [r.id, r.personRemoved === true]), [['r1', false], ['r2', true]])
})

test('前端離線時的作廢算法與伺服器一致', async () => {
  const before = (await pc('GET', '/api/state')).json
  const plan = planVoid(before, ['r1', 'r3', 'nope'], { removePeople: true })
  await voidWins({ ids: ['r1', 'r3', 'nope'], removePeople: true })
  assert.deepEqual(plan.records.map((r) => r.id), ids('records'))
  assert.deepEqual(plan.people.map((p) => p.id), ids('people'))
  assert.deepEqual(plan.voided.map((r) => [r.id, r.personRemoved === true]), readFile('voided').map((r) => [r.id, r.personRemoved === true]))
})

test('找不到記錄或沒指定時說明原因，資料不變', async () => {
  const { rev } = (await pc('GET', '/api/state')).json
  const missing = await voidWins({ ids: ['nope'] })
  assert.equal(missing.status, 404)
  assert.match(missing.json.error, /找不到/)
  for (const body of [{}, { ids: [] }, { ids: 'r1' }, { ids: [1, null] }]) {
    assert.equal((await voidWins(body)).status, 400, JSON.stringify(body))
  }
  assert.deepEqual(ids('records'), ['r1', 'r2', 'r3'])
  assert.equal((await pc('GET', '/api/state')).json.rev, rev)

  await voidWins({ ids: ['r1'] })
  assert.equal((await voidWins({ ids: ['r1'] })).status, 404, '同一筆不能作廢兩次')
  assert.deepEqual(ids('voided'), ['r1'])
})

test('手機不能作廢，也不能改作廢清單', async () => {
  const refused = await voidWins({ ids: ['r1'] }, phone)
  assert.equal(refused.status, 403)
  assert.deepEqual(ids('records'), ['r1', 'r2', 'r3'])

  await voidWins({ ids: ['r1'] })
  const res = await phone('PATCH', '/api/state', { voided: [] })
  assert.ok(res.json.ignored.includes('voided'))
  assert.deepEqual(ids('voided'), ['r1'])
})

/* ---------------------------- 接力抽獎的記錄 ---------------------------- */

const recordOf = (person) => readFile('records').find((r) => r.person.id === person && r.relayId)
const winners = () => readFile('records').filter((r) => r.relayId).map((r) => r.person.id)
/** 沒有人中過獎，照名單順序由 E1 開始；獎品只有兩份 */
async function enterRelay() {
  await reset({ records: [] })
  await relay('enter', { stepId: 'relay1' })
}

test('接力：抽完的場次作廢一筆並重抽，場次重新開啟，由下一位接著抽', async () => {
  await enterRelay()
  await pressUntil('finished') // 兩份獎品由名單前兩位抽走，E3 之後沒輪到
  assert.deepEqual(winners(), ['E1', 'E2'])

  const res = await voidWins({ ids: [recordOf('E2').id], redraw: true })
  assert.equal(res.status, 200)
  let { session } = (await pc('GET', '/api/relay')).json
  assert.deepEqual([session.step, session.done, session.giftsLeft], ['order', 1, 1])
  assert.deepEqual(session.history.map((h) => h.person.id), ['E1'])
  assert.deepEqual(session.upcoming.map((p) => p.id), ['E3', 'E4', 'E5', 'E2'], '作廢的人排到最後')

  session = await pressUntil('gift')
  assert.equal(session.current.id, 'E3')
  await pressUntil('finished')
  assert.deepEqual(winners(), ['E1', 'E3'])
})

test('接力：只作廢不重抽時，抽完的場次維持已完成，得主與剩餘獎品會更新', async () => {
  await enterRelay()
  await pressUntil('finished')
  await voidWins({ ids: [recordOf('E2').id] })
  const { session, sessions } = (await pc('GET', '/api/relay')).json
  assert.equal(session.step, 'finished')
  assert.deepEqual(session.history.map((h) => h.person.id), ['E1'])
  assert.deepEqual([sessions[0].done, sessions[0].giftsLeft], [1, 1])
})

test('接力：畫面正顯示的得主被作廢時，回到等下一位上台', async () => {
  await enterRelay()
  await pressUntil('result')
  await voidWins({ ids: [recordOf('E1').id] })
  const { session } = (await pc('GET', '/api/relay')).json
  assert.deepEqual([session.step, session.done, session.giftsLeft], ['order', 0, 2])
  assert.deepEqual(session.upcoming.map((p) => p.id), ['E2', 'E3', 'E4', 'E5', 'E1'])
})

test('接力：作廢並移出名單的人不會再排進順序', async () => {
  await enterRelay()
  await pressUntil('result')
  await voidWins({ ids: [recordOf('E1').id], removePeople: true })
  const { session } = (await pc('GET', '/api/relay')).json
  assert.deepEqual(session.upcoming.map((p) => p.id), ['E2', 'E3', 'E4', 'E5'])
  assert.ok(!ids('people').includes('E1'))
})

test('接力滾動中不能作廢', async () => {
  await relay('enter', { stepId: 'relay1' })
  await pressUntil('rolling-gift')
  const res = await voidWins({ ids: ['r1'] })
  assert.equal(res.status, 409)
  assert.match(res.json.error, /進行中/)
  assert.deepEqual(ids('records'), ['r1', 'r2', 'r3'])
})

/* ---------------------------- 審查後補上的情況 ---------------------------- */

test('全部作廢之後再清空記錄：接力進度一樣會清掉', async () => {
  await enterRelay()
  await pressUntil('finished')
  await voidWins({ ids: ids('records') })
  assert.deepEqual(ids('records'), [])
  assert.equal(readFile('voided').length, 2)
  await pc('PATCH', '/api/state', { records: [], voided: [] })
  const view = (await pc('GET', '/api/relay')).json
  assert.equal(view.session, null)
  assert.deepEqual(view.sessions, [])
  assert.deepEqual(readFile('voided'), [])
})

test('手機讀不到作廢清單（誰沒到、誰放棄），其他資料照舊', async () => {
  await voidWins({ ids: ['r1'], removePeople: true })
  const seen = (await phone('GET', '/api/state')).json
  assert.equal(seen.voided, undefined)
  assert.deepEqual(seen.records.map((r) => r.id), ['r2', 'r3'])
  assert.deepEqual((await pc('GET', '/api/state')).json.voided.map((r) => r.id), ['r1'])
})

test('接力：輪到時因為已在別處中獎被略過的人，那筆記錄作廢後回到這一場', async () => {
  await enterRelay()
  let session = await pressUntil('gift')
  assert.equal(session.current.id, 'E1')
  await pc('PATCH', '/api/state', { appendRecords: [rec('o2', 'E2', 'small', 'roundX')] }) // 等上台的 E2 在一般抽獎中獎了
  await pressUntil('result')
  session = await pressUntil('gift')
  assert.equal(session.current.id, 'E3', 'E2 已在別處中獎，輪到時略過')
  assert.deepEqual(session.skipped.map((p) => [p.id, p.reason]), [['E2', 'ineligible']])

  await voidWins({ ids: ['o2'] })
  session = (await pc('GET', '/api/relay')).json.session
  assert.deepEqual(session.skipped, [])
  assert.deepEqual(session.upcoming.map((p) => p.id), ['E4', 'E5', 'E2'], '排到最後，還能上台')
  assert.equal(session.current.id, 'E3', '正在台上的人不受影響')
})

test('接力：開場時已中獎而沒排進順序的人，那筆記錄作廢後排到最後', async () => {
  await reset({ records: [rec('r1', 'E1', 'small', 'roundA')] })
  await relay('enter', { stepId: 'relay1' })
  let session = await pressUntil('gift')
  assert.equal(session.current.id, 'E2')
  assert.deepEqual(session.upcoming.map((p) => p.id), ['E3', 'E4', 'E5'])

  await voidWins({ ids: ['r1'] })
  session = (await pc('GET', '/api/relay')).json.session
  assert.deepEqual(session.upcoming.map((p) => p.id), ['E3', 'E4', 'E5', 'E1'])
  assert.equal(session.current.id, 'E2')
})

test('上次作廢只寫到一半（記錄同時留在兩邊）：再作廢一次就補齊，作廢清單不會重複', async () => {
  await pc('PATCH', '/api/state', { voided: [{ ...rec('r1', 'E1', 'small', 'roundA'), voidedAt: '2026-01-01T12:30:00.000Z' }] })
  const res = await voidWins({ ids: ['r1'] })
  assert.equal(res.status, 200)
  assert.deepEqual(ids('records'), ['r2', 'r3'])
  assert.deepEqual(ids('voided'), ['r1'])
})

test('作廢清單的檔案被改壞（不是清單）時，抽獎與作廢照常運作', async () => {
  fs.writeFileSync(path.join(dataDir, 'voided.json'), '{}')
  assert.deepEqual((await pc('GET', '/api/state')).json.voided, [])
  const extra = rec('r9', 'E4', 'small', 'roundC')
  const added = await pc('PATCH', '/api/state', { appendRecords: [extra] })
  assert.equal(added.status, 200)
  assert.deepEqual(ids('records'), ['r1', 'r2', 'r3', 'r9'])
  assert.equal((await voidWins({ ids: ['r9'] })).status, 200)
  assert.deepEqual(ids('voided'), ['r9'])
})

test('一次作廢太多筆：明確說明上限，不是「請選擇記錄」', async () => {
  const res = await voidWins({ ids: Array.from({ length: 10001 }, (_, i) => `x${i}`) })
  assert.equal(res.status, 400)
  assert.match(res.json.error, /最多/)
})
