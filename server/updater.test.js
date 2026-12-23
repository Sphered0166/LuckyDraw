import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  buildReleaseTagUrl,
  compareVersions,
  createWebUpdaterController,
  formatReleaseNotes,
  formatUpdaterError,
  handleUpdaterApi,
  setUpdaterController,
} from './updater.js'
import { prepareReleaseAssets } from '../scripts/prepare-release-assets.mjs'
import { buildSite } from '../scripts/build-site.mjs'

const UPSTREAM = /likeasuka|RootinTu/i

function createMockRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead(status, headers) {
      this.statusCode = status
      this.headers = headers || {}
    },
    end(chunk) {
      this.body = chunk ? String(chunk) : ''
    },
    json() {
      return JSON.parse(this.body || '{}')
    },
  }
}

test('compareVersions handles v-prefix and semantic ordering', () => {
  assert.equal(compareVersions('v1.5.4', '1.5.3'), 1)
  assert.equal(compareVersions('1.5.3', '1.5.3'), 0)
  assert.equal(compareVersions('1.5.3', '1.6.0'), -1)
  assert.equal(compareVersions('2.0.0', '1.99.99'), 1)
  assert.equal(compareVersions('1.10.0', '1.2.9'), 1)
})

test('formatReleaseNotes strips HTML tags, formats arrays, and bounds length', () => {
  assert.equal(formatReleaseNotes('<p>第一行</p><ul><li>條目一</li><li>條目二</li></ul>'), '第一行\n- 條目一\n- 條目二')
  assert.equal(
    formatReleaseNotes([{ version: '1.5.4', note: '新增自動更新' }]),
    'v1.5.4\n新增自動更新',
  )
  assert.equal(formatReleaseNotes('a'.repeat(2000)).length, 1601)
})

test('formatUpdaterError returns user-friendly Chinese messages', () => {
  assert.match(formatUpdaterError(new Error('ERR_NAME_NOT_RESOLVED')), /無法連線更新伺服器/)
  assert.match(formatUpdaterError(new Error('Cannot find latest.yml')), /latest\.yml/)
  assert.match(formatUpdaterError(new Error('ERR_UPDATER_INVALID_SIGNATURE')), /簽章驗證未通過/)
  assert.match(formatUpdaterError(new Error('sha512 checksum mismatch')), /完整性驗證失敗/)
})

test('createWebUpdaterController prefers official release.json and falls back to GitHub Releases', async () => {
  const calls = []
  const controller = createWebUpdaterController({
    currentVersion: '1.5.4',
    siteUrl: 'https://draw.example.com',
    fetchImpl: async (url) => {
      calls.push(String(url))
      if (String(url).includes('draw.example.com')) {
        throw new Error('ECONNREFUSED')
      }
      return {
        ok: true,
        json: async () => ({
          tag_name: 'v1.5.4',
          name: 'v1.5.4',
          published_at: '2026-12-16T02:42:38Z',
          html_url: 'https://github.com/example/lucky/releases/tag/v1.5.4',
        }),
      }
    },
  })

  const latest = await controller.checkForUpdates()
  assert.equal(calls.length, 2)
  assert.match(calls[0], /^https:\/\/draw\.example\.com\/release\.json\?/)
  assert.match(calls[1], /api\.github\.com/)
  assert.equal(latest.status, 'not-available')
  assert.equal(latest.latestVersion, '1.5.4')
  await assert.rejects(() => controller.downloadUpdate(), /非安裝檔模式/)
})

test('沒有設定下載網站時，只查詢本專案的 GitHub Releases', async () => {
  const calls = []
  const controller = createWebUpdaterController({
    currentVersion: '1.5.4',
    fetchImpl: async (url) => {
      calls.push(String(url))
      return { ok: true, json: async () => ({ tag_name: 'v1.6.0', name: 'v1.6.0' }) }
    },
  })

  const latest = await controller.checkForUpdates()
  assert.equal(calls.length, 1)
  assert.match(calls[0], /^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/releases\/latest$/)
  assert.equal(UPSTREAM.test(calls[0]), false)
  assert.equal(latest.status, 'available')
  assert.match(latest.releaseUrl, /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases$/)
  assert.equal(UPSTREAM.test(latest.releaseUrl), false)
  assert.equal(UPSTREAM.test((await controller.openReleases()).url), false)
})

test('版本說明連結指向設定的下載網站，沒有設定時指向本專案的發布頁', () => {
  assert.equal(buildReleaseTagUrl('1.6.0', 'https://draw.example.com'), 'https://draw.example.com/#release-notes')
  assert.equal(buildReleaseTagUrl('', 'https://draw.example.com'), 'https://draw.example.com')
  assert.match(buildReleaseTagUrl('v1.6.0'), /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/tag\/v1\.6\.0$/)
  assert.match(buildReleaseTagUrl(''), /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases$/)
  assert.equal(UPSTREAM.test(buildReleaseTagUrl('1.6.0') + buildReleaseTagUrl('')), false)
})

test('程式碼裡沒有原作者的網址', () => {
  const root = path.join(import.meta.dirname, '..')
  const hits = ['server', 'electron', 'src'].flatMap((dir) =>
    fs.readdirSync(path.join(root, dir), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(js|mjs|ts|tsx|css|html|ps1)$/.test(entry.name) && !/\.test\./.test(entry.name))
      .map((entry) => path.join(entry.parentPath, entry.name))
      .filter((file) => UPSTREAM.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(root, file)))
  assert.deepEqual(hits, [])
  for (const err of ['ERR_NAME_NOT_RESOLVED', 'HTTP 403', 'Cannot find latest.yml']) {
    assert.equal(UPSTREAM.test(formatUpdaterError(new Error(err))), false)
  }
})

test('handleUpdaterApi restricts mutating endpoints to local requests and delegates to active controller', async () => {
  let checkCalls = 0
  setUpdaterController({
    getState: () => ({ status: 'available', currentVersion: '1.5.3', latestVersion: '1.5.4', supported: true }),
    checkForUpdates: async () => {
      checkCalls += 1
      return { status: 'available', currentVersion: '1.5.3', latestVersion: '1.5.4', supported: true }
    },
    downloadUpdate: async () => ({ status: 'downloading', latestVersion: '1.5.4' }),
    installUpdate: async () => ({ ok: true, installing: true }),
    openReleases: async () => ({ opened: true, url: 'https://github.com/example/lucky/releases/tag/v1.5.4' }),
  })

  try {
    // 區域網路非本機只讀 GET 允許，POST 操作被拒絕
    const remoteGet = createMockRes()
    assert.equal(await handleUpdaterApi({ method: 'GET' }, remoteGet, '/api/updater/status', { ok: true, local: false }), true)
    assert.equal(remoteGet.statusCode, 200)
    assert.equal(remoteGet.json().latestVersion, '1.5.4')

    const remotePost = createMockRes()
    assert.equal(await handleUpdaterApi({ method: 'POST' }, remotePost, '/api/updater/check', { ok: true, local: false }), true)
    assert.equal(remotePost.statusCode, 403)
    assert.equal(checkCalls, 0)

    // 本機 POST 正常委託執行
    const localCheck = createMockRes()
    assert.equal(await handleUpdaterApi({ method: 'POST' }, localCheck, '/api/updater/check', { ok: true, local: true }), true)
    assert.equal(localCheck.statusCode, 200)
    assert.equal(checkCalls, 1)

    const localInstall = createMockRes()
    assert.equal(await handleUpdaterApi({ method: 'POST' }, localInstall, '/api/updater/install', { ok: true, local: true }), true)
    assert.equal(localInstall.statusCode, 200)
    assert.equal(localInstall.json().installing, true)
  } finally {
    setUpdaterController(null)
  }
})

test('prepareReleaseAssets validates latest.yml SHA512, blockmap, tag match, and generates sha256 file', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-release-'))
  try {
    const releaseDir = path.join(tmpDir, 'release')
    fs.mkdirSync(releaseDir, { recursive: true })
    fs.writeFileSync(path.join(tmpDir, 'package.json'), JSON.stringify({ version: '1.5.4' }))

    const installerName = 'LuckyNight-Setup-1.5.4.exe'
    const installerContent = Buffer.from('fake-nsis-installer-binary-payload')
    const sha512 = crypto.createHash('sha512').update(installerContent).digest('base64')
    const sha256 = crypto.createHash('sha256').update(installerContent).digest('hex')

    fs.writeFileSync(path.join(releaseDir, installerName), installerContent)
    fs.writeFileSync(path.join(releaseDir, `${installerName}.blockmap`), Buffer.from('fake-blockmap'))
    fs.writeFileSync(
      path.join(releaseDir, 'latest.yml'),
      `version: 1.5.4\nfiles:\n  - url: ${installerName}\n    sha512: ${sha512}\n    size: ${installerContent.length}\npath: ${installerName}\nsha512: ${sha512}\nreleaseDate: '2026-12-16T08:00:00.000Z'\n`,
    )

    // 正常驗證與生成 .sha256
    const result = prepareReleaseAssets({ projectRoot: tmpDir, releaseDir, expectedTag: 'v1.5.4' })
    assert.equal(result.version, '1.5.4')
    assert.equal(result.tag, 'v1.5.4')
    assert.equal(result.sha256, sha256)
    assert.equal(fs.readFileSync(result.sha256Path, 'utf8'), `${sha256}  ${installerName}\n`)

    // 標籤不一致必須攔截
    assert.throws(
      () => prepareReleaseAssets({ projectRoot: tmpDir, releaseDir, expectedTag: 'v1.5.5' }),
      /不一致/,
    )

    // latest.yml sha512 被篡改必須攔截
    fs.writeFileSync(
      path.join(releaseDir, 'latest.yml'),
      `version: 1.5.4\npath: ${installerName}\nsha512: tampered-hash\n`,
    )
    assert.throws(
      () => prepareReleaseAssets({ projectRoot: tmpDir, releaseDir, expectedTag: 'v1.5.4' }),
      /sha512/,
    )

    // 缺少 blockmap 必須攔截
    fs.unlinkSync(path.join(releaseDir, `${installerName}.blockmap`))
    assert.throws(
      () => prepareReleaseAssets({ projectRoot: tmpDir, releaseDir, expectedTag: 'v1.5.4' }),
      /blockmap/,
    )
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('buildSite renders static landing page and release.json with escaped metadata and zero leftover tokens', () => {
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-site-'))
  try {
    const outDir = path.join(tmpOut, 'site-dist')
    const { metadata } = buildSite({
      outDir,
      version: '1.5.5',
      name: 'v1.5.5 <官網測試>',
      notes: '## 亮點\n- 支援 <script> 轉義',
      sha256: 'a'.repeat(64),
      size: 130_000_000,
      releaseDate: '2026-12-16T08:00:00.000Z',
      siteUrl: 'https://draw.example.com',
    })

    assert.equal(metadata.version, '1.5.5')
    assert.equal(metadata.downloadUrl, 'https://draw.example.com/updates/LuckyNight-Setup-1.5.5.exe')
    const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8')
    assert.equal(/\{\{[A-Z0-9_]+\}\}/.test(html), false, '模板不應殘留未替換佔位符')
    assert.match(html, /LuckyNight-Setup-1\.5\.5\.exe/)
    assert.match(html, /&lt;script&gt;/)
    assert.equal(fs.existsSync(path.join(outDir, 'assets', 'site.css')), true)
    assert.equal(fs.existsSync(path.join(outDir, 'assets', 'site.js')), true)
    assert.equal(fs.existsSync(path.join(outDir, 'release.json')), true)
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true })
  }
})
