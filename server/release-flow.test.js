import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildSite } from '../scripts/build-site.mjs'

const ROOT = path.join(import.meta.dirname, '..')
const UPSTREAM = /likeasuka|RootinTu/i

function listFiles(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(dir, entry.name))
}

function withSite(options, check) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-flow-'))
  try {
    const outDir = path.join(tmp, 'site-dist')
    const { metadata } = buildSite({
      outDir,
      version: '1.5.6',
      sha256: 'b'.repeat(64),
      size: 130_000_000,
      releaseDate: '2026-12-23T08:00:00.000Z',
      ...options,
    })
    check({
      metadata,
      html: fs.readFileSync(path.join(outDir, 'index.html'), 'utf8'),
      json: fs.readFileSync(path.join(outDir, 'release.json'), 'utf8'),
    })
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

test('發佈流程的檔案裡沒有原作者的網址', () => {
  const files = [
    ...listFiles('.github/workflows'),
    ...listFiles('scripts'),
    ...listFiles('site'),
  ]
  assert.ok(files.length > 5, '應該掃到流水線、腳本與引導站範本')
  const hits = files.filter((file) => UPSTREAM.test(fs.readFileSync(path.join(ROOT, file), 'utf8')))
  assert.deepEqual(hits, [])
})

test('引導站的網址來自設定，不寫死在腳本裡', () => {
  withSite({ siteUrl: 'https://draw.example.com/', repoUrl: 'https://github.com/example/lucky', env: {} }, ({ metadata, html, json }) => {
    assert.equal(metadata.siteUrl, 'https://draw.example.com')
    assert.equal(metadata.downloadUrl, 'https://draw.example.com/updates/LuckyNight-Setup-1.5.6.exe')
    assert.equal(metadata.sha256Url, 'https://draw.example.com/updates/LuckyNight-Setup-1.5.6.exe.sha256')
    assert.equal(metadata.latestYmlUrl, 'https://draw.example.com/updates/latest.yml')
    assert.equal(metadata.githubReleaseUrl, 'https://github.com/example/lucky/releases/tag/v1.5.6')
    assert.match(html, /href="https:\/\/github\.com\/example\/lucky"/)
    assert.equal(UPSTREAM.test(html), false)
    assert.equal(UPSTREAM.test(json), false)
  })
})

test('流水線裡的設定值會被採用', () => {
  const env = { SITE_URL: 'https://draw.example.com/party/', GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'example/lucky' }
  withSite({ env }, ({ metadata }) => {
    assert.equal(metadata.siteUrl, 'https://draw.example.com/party')
    assert.equal(metadata.downloadUrl, 'https://draw.example.com/party/updates/LuckyNight-Setup-1.5.6.exe')
    assert.equal(metadata.githubReleaseUrl, 'https://github.com/example/lucky/releases/tag/v1.5.6')
  })
})

test('沒有設定引導站網址時，下載連結指向這個儲存庫的 GitHub Release', () => {
  withSite({ repoUrl: 'https://github.com/example/lucky', env: {} }, ({ metadata, html, json }) => {
    assert.equal(metadata.siteUrl, 'https://github.com/example/lucky/releases')
    assert.equal(metadata.downloadUrl, 'https://github.com/example/lucky/releases/download/v1.5.6/LuckyNight-Setup-1.5.6.exe')
    assert.equal(metadata.sha256Url, 'https://github.com/example/lucky/releases/download/v1.5.6/LuckyNight-Setup-1.5.6.exe.sha256')
    assert.equal(metadata.latestYmlUrl, 'https://github.com/example/lucky/releases/download/v1.5.6/latest.yml')
    assert.equal(UPSTREAM.test(html), false)
    assert.equal(UPSTREAM.test(json), false)
  })
})

test('什麼都沒設定時也不會指向原作者', () => {
  withSite({ env: {} }, ({ metadata, html, json }) => {
    assert.match(metadata.downloadUrl, /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/v1\.5\.6\/LuckyNight-Setup-1\.5\.6\.exe$/)
    assert.equal(UPSTREAM.test(html), false)
    assert.equal(UPSTREAM.test(json), false)
  })
})

test('引導站網址不是 http(s) 網址時直接報錯', () => {
  for (const siteUrl of ['draw.example.com', 'javascript:alert(1)', 'ftp://draw.example.com']) {
    assert.throws(() => withSite({ siteUrl, env: {} }, () => {}), /SITE_URL/, siteUrl)
  }
})
