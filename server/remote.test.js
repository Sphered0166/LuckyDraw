import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { PassThrough } from 'node:stream'

function mockReq({ method = 'GET', url = '/api/health', remoteAddress = '192.168.1.88', headers = {}, body = '' } = {}) {
  const stream = new PassThrough()
  stream.method = method
  stream.url = url
  // 與真實瀏覽器一致：本機連線的 Host 是 127.0.0.1，區域網路裝置連的是電腦的區網 IP
  const host = remoteAddress === '127.0.0.1' ? '127.0.0.1:5273' : '192.168.1.20:5273'
  stream.headers = { host, ...headers }
  stream.socket = { remoteAddress, localPort: 5273 }
  if (body) stream.end(body)
  else stream.end()
  return stream
}

function mockRes() {
  const headers = {}
  const chunks = []
  let resolveEnd
  const done = new Promise((r) => { resolveEnd = r })
  const res = {
    statusCode: 200,
    destroyed: false,
    headers,
    setHeader(k, v) { headers[k.toLowerCase()] = v },
    writeHead(status, extra = {}) {
      res.statusCode = status
      for (const [k, v] of Object.entries(extra)) headers[k.toLowerCase()] = v
    },
    write(chunk) { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))) },
    end(chunk) {
      if (chunk) res.write(chunk)
      res.destroyed = true
      resolveEnd()
    },
    on() {},
    done,
    text: () => Buffer.concat(chunks).toString('utf8'),
    json: () => JSON.parse(Buffer.concat(chunks).toString('utf8')),
  }
  return res
}

test('remote auth enforces pairing token for non-loopback clients while keeping loopback open', async () => {
  const originalDir = process.cwd()
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-remote-'))
  try {
    process.chdir(tmpDir)
    const { handleApi } = await import('./api.js')
    const { getRemoteState, setRemoteEnabled, rotateRemoteToken } = await import('./remote.js')
    setRemoteEnabled(true)
    const initialToken = rotateRemoteToken()

    // 1. Remote client without token gets 401 on /api/state
    const res401 = mockRes()
    await handleApi(mockReq({ url: '/api/state', remoteAddress: '192.168.1.88' }), res401)
    assert.equal(res401.statusCode, 401)

    // 2. Remote client gets public health showing unauthorized (without leaking dataDir)
    const resHealth = mockRes()
    await handleApi(mockReq({ url: '/api/health', remoteAddress: '192.168.1.88' }), resHealth)
    assert.equal(resHealth.statusCode, 200)
    const health = resHealth.json()
    assert.equal(health.authorized, false)
    assert.equal(health.isLocal, false)
    assert.equal(health.dataDir, undefined)

    // 3. Wrong token fails auth
    const resBadAuth = mockRes()
    await handleApi(
      mockReq({ method: 'POST', url: '/api/remote/auth', body: JSON.stringify({ token: 'WRONGCOD' }) }),
      resBadAuth,
    )
    assert.equal(resBadAuth.statusCode, 401)

    // 4. Correct token (even lowercase/with hyphen) succeeds and sets HttpOnly cookie
    const formatted = `${initialToken.slice(0, 4).toLowerCase()}-${initialToken.slice(4).toLowerCase()}`
    const resGoodAuth = mockRes()
    await handleApi(
      mockReq({ method: 'POST', url: '/api/remote/auth', body: JSON.stringify({ token: formatted }) }),
      resGoodAuth,
    )
    assert.equal(resGoodAuth.statusCode, 200)
    const cookieHeader = String(resGoodAuth.headers['set-cookie'] || '')
    assert.match(cookieHeader, /ln_remote_token=/)
    assert.match(cookieHeader, /HttpOnly/)
    const cookiePair = cookieHeader.split(';')[0]

    // 5. Cookie grants access to /api/state
    const resStateCookie = mockRes()
    await handleApi(
      mockReq({ url: '/api/state', remoteAddress: '192.168.1.88', headers: { cookie: cookiePair } }),
      resStateCookie,
    )
    assert.equal(resStateCookie.statusCode, 200)

    // 6. Header X-Remote-Token grants access to /api/state
    const resStateHeader = mockRes()
    await handleApi(
      mockReq({ url: '/api/state', remoteAddress: '192.168.1.88', headers: { 'x-remote-token': initialToken } }),
      resStateHeader,
    )
    assert.equal(resStateHeader.statusCode, 200)

    // 7. Remote client CANNOT change remote config (local-only)
    const resConfigRemote = mockRes()
    await handleApi(
      mockReq({
        method: 'POST',
        url: '/api/remote/config',
        remoteAddress: '192.168.1.88',
        headers: { 'x-remote-token': initialToken },
        body: JSON.stringify({ enabled: false }),
      }),
      resConfigRemote,
    )
    assert.equal(resConfigRemote.statusCode, 403)

    // 8. Loopback client can access /api/state without token and rotate token
    const resLocalState = mockRes()
    await handleApi(mockReq({ url: '/api/state', remoteAddress: '127.0.0.1' }), resLocalState)
    assert.equal(resLocalState.statusCode, 200)

    const resRotate = mockRes()
    await handleApi(
      mockReq({
        method: 'POST',
        url: '/api/remote/config',
        remoteAddress: '127.0.0.1',
        body: JSON.stringify({ resetToken: true }),
      }),
      resRotate,
    )
    assert.equal(resRotate.statusCode, 200)
    const rotatedInfo = resRotate.json()
    assert.notEqual(rotatedInfo.token, initialToken)
    assert.equal(rotatedInfo.token, getRemoteState().token)

    // 9. Old token is now rejected
    const resOldToken = mockRes()
    await handleApi(
      mockReq({ url: '/api/state', remoteAddress: '192.168.1.88', headers: { 'x-remote-token': initialToken } }),
      resOldToken,
    )
    assert.equal(resOldToken.statusCode, 401)

    // 10. Disabling remote returns 403 even with current token
    const resDisable = mockRes()
    await handleApi(
      mockReq({
        method: 'POST',
        url: '/api/remote/config',
        remoteAddress: '127.0.0.1',
        body: JSON.stringify({ enabled: false }),
      }),
      resDisable,
    )
    assert.equal(resDisable.statusCode, 200)
    const resBlocked = mockRes()
    await handleApi(
      mockReq({ url: '/api/state', remoteAddress: '192.168.1.88', headers: { 'x-remote-token': rotatedInfo.token } }),
      resBlocked,
    )
    assert.equal(resBlocked.statusCode, 403)

    setRemoteEnabled(true)
  } finally {
    process.chdir(originalDir)
    const safeRoot = path.resolve(os.tmpdir()) + path.sep
    if (path.resolve(tmpDir).startsWith(safeRoot)) fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('POST /api/live relays real-time lottery/control messages over SSE and rejects invalid types', { timeout: 10000 }, async () => {
  const originalDir = process.cwd()
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-live-'))
  let server
  let controller

  try {
    process.chdir(tmpDir)
    const { handleApi } = await import('./api.js')
    server = http.createServer((req, res) => { void handleApi(req, res) })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}`

    controller = new AbortController()
    const sse = await fetch(`${base}/api/events`, { signal: controller.signal })
    assert.equal(sse.status, 200)
    const reader = sse.body.getReader()
    await reader.read() // connected comment

    const bad = await fetch(`${base}/api/live`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ t: 'unknown', from: 'phone-1' }),
    })
    assert.equal(bad.status, 400)

    const payload = { t: 'cmd', from: 'phone-1', seq: 1, cmd: { kind: 'bgm', action: 'toggle' } }
    const good = await fetch(`${base}/api/live`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    assert.equal(good.status, 200)

    const chunk = new TextDecoder().decode((await reader.read()).value)
    assert.match(chunk, /event: live/)
    assert.match(chunk, /"from":"phone-1"/)
    assert.match(chunk, /"kind":"bgm"/)

    controller.abort()
  } finally {
    controller?.abort()
    await new Promise((resolve) => server?.close(resolve) ?? resolve())
    process.chdir(originalDir)
    const safeRoot = path.resolve(os.tmpdir()) + path.sep
    if (path.resolve(tmpDir).startsWith(safeRoot)) fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('QR code encoder produces structurally valid matrices across URL lengths', async () => {
  const esbuild = await import('esbuild')
  const built = await esbuild.build({
    entryPoints: [path.resolve('src/lib/qrcode.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  })
  const modUrl = `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`
  const { encodeQr, qrSvgPath } = await import(modUrl)

  const samples = [
    'http://192.168.1.20:5273/#/remote?token=ABCD1234',
    'http://10.0.0.5:5273/#/remote?token=K9M3P7Q2',
    'http://192.168.100.200:5273/#/remote?token=XYZ98765&extra=' + 'a'.repeat(110),
  ]

  for (const sample of samples) {
    const qr = encodeQr(sample)
    const expectedSize = qr.version * 4 + 17
    assert.equal(qr.size, expectedSize)
    assert.equal(qr.modules.length, expectedSize * expectedSize)
    const at = (r, c) => qr.modules[r * qr.size + c]

    // Finder centers (3x3 dark) + dark module
    assert.equal(at(3, 3), 1)
    assert.equal(at(3, qr.size - 4), 1)
    assert.equal(at(qr.size - 4, 3), 1)
    assert.equal(at(qr.size - 8, 8), 1)

    // Timing patterns alternating
    for (let i = 8; i < qr.size - 8; i += 1) {
      assert.equal(at(6, i), i % 2 === 0 ? 1 : 0)
      assert.equal(at(i, 6), i % 2 === 0 ? 1 : 0)
    }

    const svg = qrSvgPath(qr)
    assert.equal(svg.viewBox, qr.size + 8)
    assert.ok(svg.d.length > 100)
  }
})
