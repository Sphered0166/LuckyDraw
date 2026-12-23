import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('隨機連接埠抽到瀏覽器禁用的號碼時，自動換一個', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-port-'))
  process.env.LUCKY_NIGHT_DATA_DIR = dir
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const { startServer } = await import('./index.js')

  // 假裝系統第一次分配到 6000
  const address = http.Server.prototype.address
  let calls = 0
  http.Server.prototype.address = function () {
    const real = address.call(this)
    return calls++ === 0 ? { ...real, port: 6000 } : real
  }
  t.after(() => { http.Server.prototype.address = address })

  const { server, port } = await startServer({ port: 0, host: '127.0.0.1' })
  t.after(() => { server.closeAllConnections(); server.close() })
  assert.equal(calls, 2)
  assert.notEqual(port, 6000)
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200)
})
