import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const certificateFile = process.env.WIN_CSC_LINK || process.env.CSC_LINK
const certificateSubject = process.env.WIN_CERT_SUBJECT

if (!certificateFile && !certificateSubject) {
  console.error('缺少程式碼簽章憑證。請設定 WIN_CSC_LINK（憑證檔案）或 WIN_CERT_SUBJECT（已安裝憑證的主題名稱）。')
  process.exit(1)
}
if (certificateFile && certificateSubject) {
  console.error('請只使用一種簽章方式：WIN_CSC_LINK 或 WIN_CERT_SUBJECT。')
  process.exit(1)
}

function run(command, args) {
  const result = spawnSync(command, args, { cwd: projectRoot, stdio: 'inherit', shell: false })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
}

run(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit'])
run(process.execPath, ['node_modules/vite/bin/vite.js', 'build'])

const builderArgs = ['node_modules/electron-builder/cli.js', '--win', 'nsis', '--publish', 'never', '--config.forceCodeSigning=true']
if (certificateSubject) {
  builderArgs.push(`--config.win.signtoolOptions.certificateSubjectName=${certificateSubject}`)
}
run(process.execPath, builderArgs)
run('powershell.exe', ['-NoProfile', '-File', 'scripts/verify-windows-signature.ps1'])
