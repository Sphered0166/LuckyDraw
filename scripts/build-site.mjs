/**
 * 官網引導站靜態建置腳本（輸出至 site-dist/）：
 * - 結合目前版本號、安裝檔大小、SHA256、發布日期與更新日誌，預渲染靜態首頁並生成 release.json；
 * - 供本地預覽（npm run site:build）與 GitHub Actions 自動發布流水線推送至自己的伺服器。
 *
 * 網址都由設定決定，不寫死在這裡：
 * - 引導站網址：SITE_URL（未設定時，下載連結改指向 GitHub Release）；
 * - 儲存庫網址：GitHub Actions 提供的 GITHUB_REPOSITORY（本機執行時使用 DEFAULT_REPO_URL）。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { hashFile, parseLatestYml } from './prepare-release-assets.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(__dirname, '..')

const DEFAULT_REPO_URL = 'https://github.com/Sphered0166/LuckyDraw'

function trimSlashes(value) {
  return String(value ?? '').trim().replace(/\/+$/, '')
}

function resolveSiteUrl(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  let url
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`SITE_URL 不是有效的網址：${raw}`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`SITE_URL 必須是 http 或 https 網址：${raw}`)
  }
  return trimSlashes(`${url.origin}${url.pathname}`)
}

function resolveRepoUrl(value, env) {
  const explicit = trimSlashes(value)
  if (explicit) return explicit
  const repository = String(env.GITHUB_REPOSITORY ?? '').trim()
  if (!repository) return DEFAULT_REPO_URL
  return `${trimSlashes(env.GITHUB_SERVER_URL) || 'https://github.com'}/${repository}`
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch])
}

function formatDateText(iso) {
  if (!iso) return new Date().toISOString().slice(0, 10)
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10)
  return d.toISOString().slice(0, 10)
}

function formatSizeText(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'Windows x64'
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function readLocalSha256(filePath) {
  if (!fs.existsSync(filePath)) return ''
  const text = fs.readFileSync(filePath, 'utf8').trim()
  const m = text.match(/^[a-fA-F0-9]{64}/)
  return m ? m[0].toLowerCase() : ''
}

export function buildSite({
  projectRoot = PROJECT_ROOT,
  outDir = path.join(projectRoot, 'site-dist'),
  version = '',
  name = '',
  notes = '',
  notesFile = '',
  sha256 = '',
  size = 0,
  releaseDate = '',
  installerName = '',
  releaseDir = path.join(projectRoot, 'release'),
  siteUrl = '',
  repoUrl = '',
  env = process.env,
} = {}) {
  const siteOrigin = resolveSiteUrl(siteUrl || env.SITE_URL)
  const githubRepoUrl = resolveRepoUrl(repoUrl, env)
  const githubReleasesUrl = `${githubRepoUrl}/releases`
  const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))
  const resolvedVersion = String(version || pkg.version || '0.0.0').trim().replace(/^v/i, '')
  const resolvedInstaller = installerName || `LuckyNight-Setup-${resolvedVersion}.exe`
  const installerPath = path.join(releaseDir, resolvedInstaller)
  const sha256Path = path.join(releaseDir, `${resolvedInstaller}.sha256`)
  const latestYmlPath = path.join(releaseDir, 'latest.yml')

  let resolvedSize = Number(size) || 0
  if (!resolvedSize && fs.existsSync(installerPath)) {
    resolvedSize = fs.statSync(installerPath).size
  }

  let resolvedSha256 = String(sha256 || '').trim().toLowerCase()
  if (!resolvedSha256) {
    resolvedSha256 = readLocalSha256(sha256Path)
  }
  if (!resolvedSha256 && fs.existsSync(installerPath)) {
    resolvedSha256 = hashFile(installerPath, 'sha256', 'hex')
  }

  let resolvedDate = String(releaseDate || '').trim()
  if (!resolvedDate && fs.existsSync(latestYmlPath)) {
    const parsed = parseLatestYml(fs.readFileSync(latestYmlPath, 'utf8'))
    if (parsed.releaseDate) resolvedDate = parsed.releaseDate
  }
  if (!resolvedDate) {
    resolvedDate = new Date().toISOString()
  }

  let resolvedNotes = String(notes || '').trim()
  if (!resolvedNotes && notesFile && fs.existsSync(notesFile)) {
    resolvedNotes = fs.readFileSync(notesFile, 'utf8').trim()
  }
  if (!resolvedNotes) {
    resolvedNotes = `## ✨ v${resolvedVersion}\n- 全螢幕 2D 自適應中獎名單、特/一等獎 1080p60 全螢幕動效\n- 規模自適應公平抽獎演算法與 PPT 原生放映流程編排`
  }

  const resolvedName = String(name || '').trim() || `v${resolvedVersion} 正式版`
  const tag = `v${resolvedVersion}`
  const downloadUrl = `./updates/${resolvedInstaller}`
  const sha256Url = `./updates/${resolvedInstaller}.sha256`
  const githubReleaseUrl = `${githubReleasesUrl}/tag/${tag}`
  // 沒有自己的引導站時，檔案只存在 GitHub Release 上
  const filesBaseUrl = siteOrigin ? `${siteOrigin}/updates` : `${githubReleasesUrl}/download/${tag}`

  const metadata = {
    version: resolvedVersion,
    tag,
    name: resolvedName,
    releaseDate: resolvedDate,
    installerName: resolvedInstaller,
    size: resolvedSize,
    sha256: resolvedSha256,
    downloadUrl: `${filesBaseUrl}/${resolvedInstaller}`,
    sha256Url: `${filesBaseUrl}/${resolvedInstaller}.sha256`,
    latestYmlUrl: `${filesBaseUrl}/latest.yml`,
    siteUrl: siteOrigin || githubReleasesUrl,
    githubReleaseUrl,
    notes: resolvedNotes,
  }

  const templatePath = path.join(projectRoot, 'site', 'template.html')
  const cssPath = path.join(projectRoot, 'site', 'site.css')
  const jsPath = path.join(projectRoot, 'site', 'site.js')
  const template = fs.readFileSync(templatePath, 'utf8')

  const sha256Short = resolvedSha256.length > 20
    ? `${resolvedSha256.slice(0, 12)}…${resolvedSha256.slice(-8)}`
    : (resolvedSha256 || '發布後自動生成')

  const replacements = {
    '{{VERSION}}': escapeHtml(resolvedVersion),
    '{{INSTALLER_NAME}}': escapeHtml(resolvedInstaller),
    '{{SIZE_TEXT}}': escapeHtml(formatSizeText(resolvedSize)),
    '{{RELEASE_DATE_TEXT}}': escapeHtml(formatDateText(resolvedDate)),
    '{{SHA256}}': escapeHtml(resolvedSha256 || '發布後自動生成'),
    '{{SHA256_SHORT}}': escapeHtml(sha256Short),
    '{{DOWNLOAD_URL}}': escapeHtml(downloadUrl),
    '{{SHA256_URL}}': escapeHtml(sha256Url),
    '{{GITHUB_REPO_URL}}': escapeHtml(githubRepoUrl),
    '{{GITHUB_RELEASES_URL}}': escapeHtml(githubReleasesUrl),
    '{{GITHUB_RELEASE_URL}}': escapeHtml(githubReleaseUrl),
    '{{RELEASE_NAME}}': escapeHtml(resolvedName),
    '{{RELEASE_NOTES}}': escapeHtml(resolvedNotes),
  }

  let html = template
  for (const [token, value] of Object.entries(replacements)) {
    html = html.split(token).join(value)
  }

  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(path.join(outDir, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8')
  fs.copyFileSync(cssPath, path.join(outDir, 'assets', 'site.css'))
  fs.copyFileSync(jsPath, path.join(outDir, 'assets', 'site.js'))
  fs.writeFileSync(path.join(outDir, 'release.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8')

  for (const icon of ['favicon.png', 'apple-touch-icon.png']) {
    const src = path.join(projectRoot, 'public', icon)
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(outDir, icon))
    }
  }

  return { outDir, metadata }
}

function readArg(flag) {
  const idx = process.argv.indexOf(flag)
  return idx >= 0 ? (process.argv[idx + 1] || '') : ''
}

const entryFile = process.argv[1] ? path.resolve(process.argv[1]) : ''
if (entryFile === fileURLToPath(import.meta.url)) {
  const { outDir, metadata } = buildSite({
    version: readArg('--version') || process.env.RELEASE_VERSION || '',
    name: readArg('--name') || process.env.RELEASE_NAME || '',
    notesFile: readArg('--notes-file') || process.env.RELEASE_NOTES_FILE || '',
    sha256: readArg('--sha256') || process.env.SHA256_HASH || '',
    size: Number(readArg('--size') || process.env.INSTALLER_SIZE || 0),
    releaseDate: readArg('--release-date') || process.env.RELEASE_DATE || '',
    outDir: readArg('--out-dir') ? path.resolve(readArg('--out-dir')) : path.join(PROJECT_ROOT, 'site-dist'),
  })
  console.log(`✓ 官網引導站已建置至 ${outDir}`)
  console.log(`  - 版本：v${metadata.version} (${metadata.installerName})`)
  console.log(`  - 下載位址：${metadata.downloadUrl}`)
}
