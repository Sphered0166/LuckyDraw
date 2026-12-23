/**
 * 開發模式（npm run dev）的 Vite 會把專案根目錄當靜態檔提供，而 data/ 就在根目錄下。
 * 名單與中獎記錄只能透過 /api（有配對碼檢查）讀取，不能被當成一般檔案下載。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after, before } from 'node:test'

// 假的專案根目錄放在本專案底下，不用系統暫存資料夾：Windows 的暫存路徑常帶 8.3 短檔名
// （例如 GitHub 執行環境的 RUNNER~1），而 Vite 在 Windows 上一律不提供路徑含「~」的檔案
const scratch = path.join(import.meta.dirname, '..', 'node_modules', '.cache')
fs.mkdirSync(scratch, { recursive: true })
const root = fs.mkdtempSync(path.join(scratch, 'lucky-night-dev-'))
const dataDir = path.join(root, 'data')
process.env.LUCKY_NIGHT_DATA_DIR = dataDir
const { createServer } = await import('vite')
const { lotteryApiPlugin } = await import('./vite-plugin.js')

const MARK = 'SECRET-MARK-7731'
let server
let base
before(async () => {
  fs.writeFileSync(path.join(root, 'public-note.txt'), 'ok')
  server = await createServer({
    root, configFile: false, logLevel: 'silent', plugins: [lotteryApiPlugin()],
    server: { host: '127.0.0.1', port: 0 }, optimizeDeps: { noDiscovery: true },
  })
  await server.listen()
  base = `http://127.0.0.1:${server.httpServer.address().port}`
  // 啟動時已建立示範資料；換成帶記號的內容，方便辨認有沒有外洩
  for (const name of ['people.json', 'records.json', 'pptx-control.log']) {
    fs.writeFileSync(path.join(dataDir, name), JSON.stringify([{ id: MARK, name: MARK, dept: MARK }]))
  }
})
after(async () => {
  await server?.close()
  fs.rmSync(root, { recursive: true, force: true })
})

test('開發伺服器不把資料目錄當靜態檔提供', async () => {
  assert.ok(fs.existsSync(path.join(dataDir, 'settings.json')), '資料檔應已建立在專案根目錄下')
  const abs = dataDir.replaceAll('\\', '/')
  const targets = [
    '/data/people.json', '/data/records.json', '/data/pptx-control.log',
    '/DATA/people.json', '/data/people.json?raw', '/data/people.json?import', '/data/people.json?url',
    '/./data/people.json', '/data%2Fpeople.json', '/d%61ta/people.json',
    `/@fs/${abs}/people.json`, `/@fs/${abs}/people.json?raw`, `/@fs/${abs}/people.json?import`,
  ]
  for (const target of targets) {
    const res = await fetch(base + target)
    const text = await res.text()
    assert.ok(!text.includes(MARK), `${target} 洩漏了資料檔內容（HTTP ${res.status}）`)
  }
})

test('其他檔案與 API 照常運作', async () => {
  assert.equal(await (await fetch(`${base}/public-note.txt`)).text(), 'ok')
  const state = await (await fetch(`${base}/api/state`)).json()
  assert.equal(state.people[0].id, MARK, '本機仍可透過 API 讀取名單')
})
