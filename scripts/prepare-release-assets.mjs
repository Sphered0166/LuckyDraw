/**
 * 發布產物驗證與 SHA256 生成腳本（供本地打包核驗與 GitHub Actions 發布流水線共用）：
 * 1. 驗證 package.json 版本號與可選 --tag 參數一致；
 * 2. 驗證 NSIS 安裝檔、.blockmap 差分檔案均存在且非空；
 * 3. 若有 latest.yml（啟用自動更新時才會產生），核對 中的 version / path / sha512 與實際安裝檔的 SHA512 一致，防止自動更新驗證失敗；
 * 4. 生成 <installer>.sha256 驗證檔案，並按需寫入 GITHUB_OUTPUT。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(__dirname, '..')

export function hashFile(filePath, algorithm, encoding = 'hex') {
  const hash = crypto.createHash(algorithm)
  hash.update(fs.readFileSync(filePath))
  return hash.digest(encoding)
}

export function parseLatestYml(content) {
  const readField = (name) => {
    const m = content.match(new RegExp(`^${name}:\\s*(.+)$`, 'm'))
    return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''
  }
  return {
    version: readField('version'),
    path: readField('path'),
    sha512: readField('sha512'),
    releaseDate: readField('releaseDate'),
  }
}

export function prepareReleaseAssets({
  projectRoot = PROJECT_ROOT,
  releaseDir = path.join(projectRoot, 'release'),
  expectedTag = '',
} = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))
  const version = String(pkg.version || '').trim()
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`package.json 版本號格式無效：${version}`)
  }

  const tag = expectedTag ? String(expectedTag).trim() : `v${version}`
  if (tag !== `v${version}`) {
    throw new Error(`發布標籤（${tag}）與 package.json 版本（v${version}）不一致，已中止發布`)
  }

  const installerName = `LuckyNight-Setup-${version}.exe`
  const blockmapName = `${installerName}.blockmap`
  const latestYmlName = 'latest.yml'
  const sha256Name = `${installerName}.sha256`

  const installerPath = path.join(releaseDir, installerName)
  const blockmapPath = path.join(releaseDir, blockmapName)
  const latestYmlPath = path.join(releaseDir, latestYmlName)
  const sha256Path = path.join(releaseDir, sha256Name)

  for (const [label, filePath] of [
    ['安裝檔', installerPath],
    ['差分清單 (.blockmap)', blockmapPath],
  ]) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`缺少必需的發布產物 ${label}：${path.relative(projectRoot, filePath)}`)
    }
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size <= 0) {
      throw new Error(`發布產物為空檔案：${path.relative(projectRoot, filePath)}`)
    }
  }

  // 停用自動更新時不會產生 latest.yml；有產生才核對
  const hasLatestYml = fs.existsSync(latestYmlPath)
  const latest = hasLatestYml ? parseLatestYml(fs.readFileSync(latestYmlPath, 'utf8')) : null
  if (latest && latest.version !== version) {
    throw new Error(`latest.yml 版本（${latest.version}）與目前版本（${version}）不一致`)
  }
  if (latest && latest.path !== installerName) {
    throw new Error(`latest.yml 安裝檔路徑（${latest.path}）與預期（${installerName}）不一致`)
  }

  const actualSha512 = hashFile(installerPath, 'sha512', 'base64')
  if (latest && latest.sha512 !== actualSha512) {
    throw new Error('latest.yml 中的 sha512 與實際安裝檔雜湊不相符，自動更新驗證將會失敗')
  }

  const sha256 = hashFile(installerPath, 'sha256', 'hex')
  fs.writeFileSync(sha256Path, `${sha256}  ${installerName}\n`, 'utf8')

  return {
    version,
    tag,
    installerName,
    installerPath,
    blockmapName,
    blockmapPath,
    latestYmlName,
    latestYmlPath: hasLatestYml ? latestYmlPath : '',
    sha256Name,
    sha256Path,
    sha256,
    sha512: actualSha512,
    size: fs.statSync(installerPath).size,
  }
}

const entryFile = process.argv[1] ? path.resolve(process.argv[1]) : ''
if (entryFile === fileURLToPath(import.meta.url)) {
  const tagIdx = process.argv.indexOf('--tag')
  const expectedTag = tagIdx >= 0 ? (process.argv[tagIdx + 1] || '') : (process.env.RELEASE_TAG || '')
  const result = prepareReleaseAssets({ expectedTag })

  console.log(`✓ 自動更新發布產物驗證通過：${result.tag}`)
  console.log(`  - 安裝檔：${result.installerName} (${(result.size / (1024 * 1024)).toFixed(1)} MB)`)
  console.log(`  - 差分清單：${result.blockmapName}`)
  if (result.latestYmlPath) console.log(`  - 更新清單：${result.latestYmlName} (SHA512 已符合)`)
  console.log(`  - SHA256：${result.sha256}`)

  const githubOutput = process.env.GITHUB_OUTPUT
  if (githubOutput) {
    const lines = [
      `version=${result.version}`,
      `tag=${result.tag}`,
      `installer_name=${result.installerName}`,
      `installer_path=${result.installerPath}`,
      `blockmap_path=${result.blockmapPath}`,
      `latest_yml_path=${result.latestYmlPath}`,
      `sha256_path=${result.sha256Path}`,
      `sha256=${result.sha256}`,
      `size=${result.size}`,
    ]
    fs.appendFileSync(githubOutput, `${lines.join('\n')}\n`, 'utf8')
  }
}
