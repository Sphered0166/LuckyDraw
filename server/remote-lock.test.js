import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test, { after, before } from 'node:test'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-lock-'))
process.env.LUCKY_NIGHT_DATA_DIR = dataDir
const { startServer } = await import('./index.js')
const { getRemoteState } = await import('./remote.js')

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

/** 模擬一台裝置：有自己的 Cookie；ip 省略時代表電腦本機 */
function client(ip) {
  const jar = {}
  const headers = () => ({
    ...(ip ? { 'x-test-ip': ip, 'user-agent': 'Mozilla/5.0 (iPhone)' } : {}),
    cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '),
  })
  const open = (method, target, body, extra) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method, path: target, headers: { ...headers(), ...extra }, agent: false }, resolve)
      req.on('error', reject)
      req.end(body && JSON.stringify(body))
    })
  return {
    jar,
    open,
    async call(method, target, body, extra) {
      const res = await open(method, target, body, extra)
      for (const line of res.headers['set-cookie'] ?? []) {
        const [pair] = line.split(';')
        jar[pair.slice(0, pair.indexOf('='))] = pair.slice(pair.indexOf('=') + 1)
      }
      let text = ''
      for await (const chunk of res) text += chunk
      return { status: res.statusCode, json: JSON.parse(text), text }
    },
    pair() { return this.call('POST', '/api/remote/auth', { token: getRemoteState().token }) },
  }
}

const pc = client()
const lock = (id) => pc.call('POST', '/api/remote/config', { lockDevice: id })
const idOf = async (c) => (await c.call('GET', '/api/health')).json.deviceId

test('鎖定後只有指定手機能操作，解除後恢復', async () => {
  const a = client('192.168.1.11')
  const b = client('192.168.1.12')
  assert.equal((await a.pair()).status, 200)
  assert.equal((await b.pair()).status, 200)
  const idA = await idOf(a)
  assert.match(idA, /^[A-Z2-9]{4}$/)
  assert.notEqual(idA, await idOf(b))
  assert.equal((await b.call('GET', '/api/state')).status, 200)

  assert.equal((await lock(idA)).status, 200)
  const attempts = [
    ['GET', '/api/state'], ['PATCH', '/api/state', { people: [] }],
    ['POST', '/api/live', { t: 'cmd', from: 'b' }], ['GET', '/api/events'],
    ['POST', '/api/display-target', { target: 'stage' }], ['GET', '/api/remote/info'],
    ['POST', '/api/remote/config', { lockDevice: null }],
  ]
  for (const [method, target, body] of attempts) {
    assert.equal((await b.call(method, target, body)).status, 423, `${method} ${target}`)
  }
  assert.equal((await a.call('GET', '/api/state')).status, 200)
  assert.equal((await pc.call('GET', '/api/state')).status, 200, '電腦本機不受影響')
  assert.ok((await pc.call('GET', '/api/state')).json.people.length > 0, '名單不應被清空')

  const health = (await b.call('GET', '/api/health')).json
  assert.equal(health.locked, true)
  assert.equal(health.authorized, false)
  assert.equal(health.dataDir, undefined)

  assert.equal((await lock(null)).status, 200)
  assert.equal((await b.call('GET', '/api/state')).status, 200)
})

test('鎖定中的新手機、偽造識別、重新配對都無法繞過', async () => {
  const a = client('192.168.1.21')
  await a.pair()
  const idA = await idOf(a)
  await lock(idA)
  const token = getRemoteState().token

  const fresh = client('192.168.1.22')
  assert.equal((await fresh.pair()).status, 423)
  assert.equal((await fresh.call('GET', '/api/state')).status, 423)
  assert.equal(fresh.jar.ln_remote_device, undefined, '被擋下的手機不應取得識別')
  // 只帶配對碼、拿看得到的 4 碼代號冒充、同一個 IP，都不行
  for (const extra of [
    { 'x-remote-token': token, cookie: '' },
    { 'x-remote-token': token, cookie: `ln_remote_device=${idA}` },
    { 'x-remote-token': token, cookie: 'ln_remote_device=__proto__', 'x-test-ip': '192.168.1.21' },
  ]) {
    assert.equal((await fresh.call('GET', '/api/state', undefined, extra)).status, 423)
  }
  // 配對碼不對時不透露鎖定狀態
  const stranger = client('192.168.1.23')
  assert.equal((await stranger.call('GET', '/api/state')).status, 401)
  assert.equal((await stranger.call('GET', '/api/health')).json.locked, false)

  // 重設配對碼不會解除鎖定；原手機用新配對碼重新配對後仍是同一台
  await pc.call('POST', '/api/remote/config', { resetToken: true })
  assert.equal((await a.call('GET', '/api/state')).status, 401)
  assert.equal((await fresh.pair()).status, 423)
  assert.equal((await a.pair()).status, 200)
  assert.equal(await idOf(a), idA)
  await lock(null)
})

test('鎖定時立即中斷其他手機的連線，裝置清單只給電腦看', { timeout: 10000 }, async () => {
  const a = client('192.168.1.31')
  const b = client('192.168.1.32')
  await a.pair()
  await b.pair()
  const [idA, idB] = [await idOf(a), await idOf(b)]
  const streamA = await a.open('GET', '/api/events')
  const streamB = await b.open('GET', '/api/events')
  let textA = ''
  streamA.on('data', (chunk) => { textA += chunk })

  const before = (await pc.call('GET', '/api/remote/info')).json.devices
  assert.deepEqual(before.map((d) => [d.id, d.label, d.online, d.locked]), [[idA, 'iPhone', true, false], [idB, 'iPhone', true, false]])
  const seenByPhone = await a.call('GET', '/api/remote/info')
  assert.equal(seenByPhone.json.devices, undefined)
  const all = JSON.stringify(before)
  assert.equal(all.includes(a.jar.ln_remote_device), false, '密鑰不可外流')

  assert.equal((await lock('ZZZZZ')).status, 404)
  assert.equal((await b.call('GET', '/api/state')).status, 200, '鎖定失敗時維持原狀')

  await lock(idA)
  let textB = ''
  for await (const chunk of streamB) textB += chunk // 連線會被伺服器結束
  assert.match(textB, /remote-revoked\ndata: {"reason":"locked"}/)
  assert.equal(textA.includes('remote-revoked'), false)

  // 被鎖定的手機離線後仍留在清單，方便改鎖別支或解除
  streamA.destroy()
  await new Promise((r) => setTimeout(r, 100))
  const later = (await pc.call('GET', '/api/remote/info')).json.devices
  assert.deepEqual(later.map((d) => [d.id, d.online, d.locked]), [[idA, false, true]])
  await lock(null)
})
