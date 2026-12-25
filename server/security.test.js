import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test, { after, before } from 'node:test'

// 資料目錄在模組載入時就會決定，必須先設定再動態載入
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-security-'))
process.env.LUCKY_NIGHT_DATA_DIR = dataDir
const { startServer } = await import('./index.js')

let server
let port

before(async () => {
  ({ server, port } = await startServer({ port: 0, host: '127.0.0.1' }))
})
after(() => {
  server.close()
  fs.rmSync(dataDir, { recursive: true, force: true })
})

function request(method, target, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: target, headers }, (res) => {
      let text = ''
      res.on('data', (chunk) => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

test('其他網站無法讀取名單、配對碼或清空記錄', async () => {
  const self = `127.0.0.1:${port}`
  const attacks = [
    { Host: self, Origin: 'https://evil.example' },
    { Host: self, Origin: 'null' },
    { Host: self, Origin: 'http://localhost:3000' },
    { Host: self, 'Sec-Fetch-Site': 'cross-site' },
    { Host: self, 'Sec-Fetch-Site': 'same-site' },
    // DNS rebinding：惡意網域解析到 127.0.0.1，Origin 與 Host 會相同
    { Host: 'evil.example', Origin: 'http://evil.example' },
    { Host: '127.0.0.1.evil.example' },
  ]
  for (const headers of attacks) {
    for (const [method, target, body] of [
      ['GET', '/api/state'],
      ['GET', '/api/remote/info'],
      ['OPTIONS', '/api/state'],
      ['PATCH', '/api/state', '{"people":[]}'],
    ]) {
      const res = await request(method, target, headers, body)
      assert.equal(res.status, 403, `${method} ${target} ${JSON.stringify(headers)}`)
      assert.equal(res.headers['access-control-allow-origin'], undefined)
    }
  }
  assert.ok(JSON.parse((await request('GET', '/api/state')).text).people.length > 0, '名單不應被清空')
})

test('程式自己的頁面可正常存取', async () => {
  for (const name of ['127.0.0.1', 'localhost', '[::1]']) {
    const host = `${name}:${port}`
    const res = await request('GET', '/api/state', { Host: host, Origin: `http://${host}`, 'Sec-Fetch-Site': 'same-origin' })
    assert.equal(res.status, 200, host)
  }
})

test('格式錯誤的網址只回 400，服務不中斷', async () => {
  for (const target of ['/%', '/%E0%A4%A', '//', '/api/assets/%']) {
    assert.ok((await request('GET', target)).status >= 400, target)
  }
  // 連請求行都不合法的原始封包
  await new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.end('GET http://[ HTTP/1.1\r\nHost: x\r\n\r\n'))
    socket.on('error', () => {})
    socket.on('close', resolve)
    socket.resume()
  })
  assert.equal((await request('GET', '/api/health')).status, 200)
})

test('軟體更新預設停用且不連外', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = () => assert.fail('不應連線到更新伺服器')
  try {
    for (const [action, status] of [['check', 200], ['download', 400], ['install', 400], ['open-releases', 200]]) {
      const res = await request('POST', `/api/updater/${action}`)
      assert.equal(res.status, status, action)
      assert.equal(res.text.includes('likeasuka'), false)
    }
    const state = JSON.parse((await request('GET', '/api/updater/status')).text)
    assert.equal(state.mode, 'disabled')
    assert.equal(state.canCheck, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('判斷是不是本機連線：連線已中斷、讀不到位址時不能當成本機', async () => {
  const { isLoopbackAddress } = await import('./remote.js')
  for (const address of [undefined, null, '']) assert.equal(isLoopbackAddress(address), false, String(address))
  for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '127.0.0.5']) assert.equal(isLoopbackAddress(address), true, address)
  for (const address of ['192.168.1.20', '::ffff:192.168.1.20', '10.0.0.1']) assert.equal(isLoopbackAddress(address), false, address)
})
