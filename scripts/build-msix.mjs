import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const releaseDir = path.join(projectRoot, 'release')
const unpackedDir = path.join(releaseDir, 'win-unpacked')
const stageDir = path.join(releaseDir, 'msix-stage')
const preview = process.argv.includes('--preview')
const packageJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))

const identityName = preview ? 'Senke.MaxPricePreview' : process.env.STORE_IDENTITY_NAME
const publisher = preview
  ? 'CN=senke, OID.2.25.311729368913984317654407730594956997722=1'
  : process.env.STORE_PUBLISHER
const publisherDisplayName = preview ? 'senke' : process.env.STORE_PUBLISHER_DISPLAY_NAME

if (!identityName || !publisher || !publisherDisplayName) {
  throw new Error('請先設定 STORE_IDENTITY_NAME、STORE_PUBLISHER 和 STORE_PUBLISHER_DISPLAY_NAME，值必須與 Partner Center 的“產品標識”完全一致。')
}
if (!/^[A-Za-z0-9][A-Za-z0-9.-]{2,49}$/.test(identityName)) {
  throw new Error('STORE_IDENTITY_NAME 格式不符合 MSIX Identity Name 要求。')
}

const xml = (value) => String(value).replace(/[<>&"']/g, (char) => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
})[char])

function findMakeAppx() {
  const kitRoot = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin'
  if (!fs.existsSync(kitRoot)) throw new Error('未找到 Windows SDK。請安裝 Windows 10/11 SDK 的 MakeAppx 工具。')
  const versions = fs.readdirSync(kitRoot).filter((name) => /^\d+\.\d+\.\d+\.\d+$/.test(name))
  versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  const found = versions.map((version) => path.join(kitRoot, version, 'x64', 'makeappx.exe'))
    .find((candidate) => fs.existsSync(candidate))
  if (!found) throw new Error('Windows SDK 中未找到 x64 makeappx.exe。')
  return found
}

function checkStagePath() {
  if (path.dirname(stageDir) !== releaseDir || path.basename(stageDir) !== 'msix-stage') {
    throw new Error('臨時打包目錄不在 release 下，已停止。')
  }
}

const versionParts = packageJson.version.split('.').map(Number)
if (versionParts.length !== 3 || versionParts.some((part) => !Number.isInteger(part) || part < 0 || part > 65535)) {
  throw new Error('package.json 中的版本號必須是三段數字，例如 1.0.0。')
}
const version = `${versionParts.join('.')}.0`

if (!fs.existsSync(unpackedDir)) throw new Error('未找到 release/win-unpacked。請先執行 npm run desktop:dir。')
const executable = `${packageJson.build.win.executableName}.exe`
if (!fs.existsSync(path.join(unpackedDir, executable))) throw new Error('未找到桌面應用可執行檔案。')

checkStagePath()
fs.rmSync(stageDir, { recursive: true, force: true })
fs.cpSync(unpackedDir, stageDir, { recursive: true })
const assetsDir = path.join(stageDir, 'Assets')
fs.mkdirSync(assetsDir, { recursive: true })
for (const name of ['StoreLogo.png', 'Square150x150Logo.png', 'Square44x44Logo.png', 'Wide310x150Logo.png']) {
  const source = path.join(projectRoot, 'build', 'msix-assets', name)
  if (!fs.existsSync(source)) throw new Error(`缺少圖示 ${name}，請先執行 python scripts/create-icon.py。`)
  fs.copyFileSync(source, path.join(assetsDir, name))
}

const displayName = 'Max_Price'
const manifest = `<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
         xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
         xmlns:uap10="http://schemas.microsoft.com/appx/manifest/uap/windows10/10"
         xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
         IgnorableNamespaces="uap rescap">
  <Identity Name="${xml(identityName)}" Publisher="${xml(publisher)}" Version="${version}" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>${xml(displayName)}</DisplayName>
    <PublisherDisplayName>${xml(publisherDisplayName)}</PublisherDisplayName>
    <Description>${xml(packageJson.description)}</Description>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Resources>
    <Resource Language="zh-TW" />
  </Resources>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.22621.0" />
  </Dependencies>
  <Applications>
    <Application Id="LuckyNight" Executable="${xml(executable)}"
                 uap10:RuntimeBehavior="packagedClassicApp" uap10:TrustLevel="mediumIL">
      <uap:VisualElements DisplayName="${xml(displayName)}" Description="${xml(packageJson.description)}"
                          Square150x150Logo="Assets\\Square150x150Logo.png"
                          Square44x44Logo="Assets\\Square44x44Logo.png" BackgroundColor="#1F0A30">
        <uap:DefaultTile Wide310x150Logo="Assets\\Wide310x150Logo.png" />
      </uap:VisualElements>
    </Application>
  </Applications>
  <Capabilities>
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
</Package>
`
fs.writeFileSync(path.join(stageDir, 'AppxManifest.xml'), manifest, 'utf8')

const suffix = preview ? '-preview' : '-store'
const output = path.join(releaseDir, `LuckyNight-${packageJson.version}-x64${suffix}.msix`)
const makeappx = findMakeAppx()
console.log(`正在生成 ${output}`)
execFileSync(makeappx, ['pack', '/o', '/h', 'SHA256', '/d', stageDir, '/p', output], { stdio: 'inherit' })
console.log(preview ? '測試包已生成；測試標識不可提交 Microsoft Store。' : 'Store MSIX 已生成；上傳前請核對 Partner Center 產品標識。')
