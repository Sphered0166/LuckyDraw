/**
 * 簡報與投影目標管理：PowerPoint 原生放映控制、PPTX 匯出預覽圖、抽獎/投影片視窗層級切換。
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { readAll, writeSections, saveAsset, deleteAssetFile, assetPath } from './store.js'
import { createPresentationQueue } from './presentation-queue.js'
import { createStatusSharing } from './presentation-status.js'
import { readBody, sendJson } from './http.js'
import { broadcastEvent } from './sse.js'
import { findFlowStep } from './flow-steps.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PRESENTATION_LIMIT = 150 * 1024 * 1024
const execFileAsync = promisify(execFile)

let focusStage = null
const runningPresentations = new Set()
const managedPresentations = new Set()
const enqueuePresentation = createPresentationQueue()
const statusSharing = createStatusSharing()

export function setPresentationFocusHandler(handler) {
  focusStage = handler
}

/** 查詢狀態時共用結果（見 presentation-status.js）；其餘指令照順序排隊執行 */
function runPresentationCommand(action, source, page, rangeStart, rangeEnd, { fresh = false } = {}) {
  const run = () => enqueuePresentation(() => executePresentationCommand(action, source, page, rangeStart, rangeEnd))
  return action === 'status' ? statusSharing.status(source, run, { fresh }) : statusSharing.command(source, run)
}

export async function stopPresentations() {
  await Promise.allSettled([...managedPresentations].map(async (source) => {
    await runPresentationCommand('stop', source, 1)
    managedPresentations.delete(source)
    runningPresentations.delete(source)
  }))
}

async function executePresentationCommand(action, source, page, rangeStart = 0, rangeEnd = 0) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-show-'))
  const script = path.join(workDir, 'control-pptx.ps1')
  try {
    // 與 COM 指令排在同一佇列，不能被別的視窗/輪詢提前改變顯示層級。
    if (action === 'pause') focusStage?.('stage')
    // PowerShell 無法直接執行 ASAR 內的腳本。
    fs.writeFileSync(script, fs.readFileSync(path.join(__dirname, 'control-pptx.ps1')))
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Sta', '-ExecutionPolicy', 'Bypass',
      '-File', script, action, source, String(page || 1), String(rangeStart), String(rangeEnd),
    ], { windowsHide: true, timeout: 45000, maxBuffer: 1024 * 1024 })
    const line = stdout.trim().split(/\r?\n/).at(-1)
    if (!line) throw new Error('PowerPoint 沒有返回放映狀態')
    const status = JSON.parse(line)
    // 目標頁準備好後才釋放抽獎大螢幕層級，避免先露出 PPT 上次停留的舊頁。
    if (status.running && action !== 'status') focusStage?.('presentation')
    return status
  } catch (error) {
    if (action !== 'status') focusStage?.('stage')
    // 腳本失敗時會在 stdout 最後一行輸出帶 error 欄位的 JSON。
    // PowerShell 5.1 的 stderr 按 GBK 編碼，直接透出 execFile 的 message
    // 會是一個畫面亂碼，所以優先提煉腳本自己給的那句乾淨錯誤。
    const out = error && typeof error.stdout === 'string' ? error.stdout : ''
    const last = out.trim().split(/\r?\n/).at(-1) || ''
    let friendly = ''
    if (last.startsWith('{')) {
      try { friendly = String(JSON.parse(last).error || '') } catch { friendly = '' }
    }
    throw friendly ? new Error(friendly) : error
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }) } catch { /* 腳本還被系統佔用時留給臨時目錄清理 */ }
  }
}

/** 抽獎與圖片放映分別使用獨立視窗，由流程播放控制選擇哪一個在前台。 */
export async function handleDisplayTarget(req, res) {
  const { target } = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}')
  if (!['stage', 'slides'].includes(target)) {
    sendJson(res, 400, { error: '無效的投影目標' })
    return
  }
  await enqueuePresentation(async () => {
    if (target === 'stage') {
      // 抽獎控制台也能直接開始抽獎，視窗切換不依賴操作員先去 PPT 播放控制頁。
      for (const source of [...runningPresentations]) {
        statusSharing.invalidate(source)
        await executePresentationCommand('pause', source, 1)
        runningPresentations.delete(source)
      }
      const { settings, prizes } = readAll()
      const flow = settings.flow
      const active = findFlowStep(flow, prizes, flow?.activeStepId)
      if (flow?.activeStepId && !['lottery', 'relay', 'ending'].includes(active?.kind)) {
        const saved = writeSections({ settings: { flow: { ...flow, activeStepId: null, slideIndex: 0 } } })
        broadcastEvent('flow-changed', saved.rev)
      }
    }
    focusStage?.(target)
  })
  sendJson(res, 200, { ok: true, target })
}

export async function handlePresentationControl(req, res) {
  if (process.platform !== 'win32') {
    sendJson(res, 400, { error: '原生放映只支援安裝了 PowerPoint 的 Windows 電腦。' })
    return
  }
  const input = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}')
  const action = String(input.action || '')
  if (!['start', 'goto', 'next', 'previous', 'pause', 'stop', 'status'].includes(action)) {
    sendJson(res, 400, { error: '無效的放映操作' })
    return
  }
  const source = assetPath(String(input.assetId || ''))
  if (!source) {
    sendJson(res, 404, { error: 'PPTX 原檔案不存在，請重新匯入。' })
    return
  }
  const page = Math.floor(Number(input.page) || 1)
  if (page < 1 || page > 200) {
    sendJson(res, 400, { error: '頁碼需在 1 到 200 之間' })
    return
  }
  const rangeStart = Math.floor(Number(input.rangeStart) || 0)
  const rangeEnd = Math.floor(Number(input.rangeEnd) || 0)
  if (action === 'start' && (rangeStart < 0 || rangeEnd < 0 || rangeStart > 200 || rangeEnd > 200 || (rangeStart && rangeEnd && rangeStart > rangeEnd))) {
    sendJson(res, 400, { error: '無效的放映頁碼範圍' })
    return
  }
  try {
    if (action === 'start') managedPresentations.add(source)
    const status = await runPresentationCommand(action, source, page, rangeStart, rangeEnd, { fresh: input.fresh === true })
    if (action === 'stop') managedPresentations.delete(source)
    sendJson(res, 200, status)
    if (status.running) {
      runningPresentations.add(source)
    } else {
      const wasRunning = runningPresentations.delete(source)
      if (action !== 'pause' && (wasRunning || action === 'stop' || action === 'next')) focusStage?.('stage')
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    sendJson(res, 500, { error: `PowerPoint 操作失敗：${detail}` })
  }
}

export async function handlePresentationUpload(req, res, url) {
  if (process.platform !== 'win32') {
    sendJson(res, 400, { error: 'PPTX 匯入需要在安裝了 PowerPoint 的 Windows 電腦上操作。可改用圖片匯入。' })
    return
  }
  const name = url.searchParams.get('name') || ''
  if (!/\.pptx$/i.test(name)) {
    sendJson(res, 400, { error: '請上傳 .pptx 檔案；含巨集的 .pptm 不支援。' })
    return
  }
  const buffer = await readBody(req, PRESENTATION_LIMIT)
  if (buffer.length < 4 || buffer.toString('ascii', 0, 2) !== 'PK') {
    sendJson(res, 400, { error: '這不是有效的 PPTX 檔案。' })
    return
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-pptx-'))
  const source = path.join(workDir, 'source.pptx')
  const output = path.join(workDir, 'slides')
  const script = path.join(workDir, 'export-pptx.ps1')
  const savedIds = []
  try {
    fs.writeFileSync(source, buffer)
    // electron-builder 會把 server/ 放進 app.asar。PowerShell 只能執行物理檔案，
    // 所以先從 ASAR 讀出腳本，寫到本次匯入的臨時目錄。
    fs.writeFileSync(script, fs.readFileSync(path.join(__dirname, 'export-pptx.ps1')))
    await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Sta', '-ExecutionPolicy', 'Bypass',
      '-File', script, source, output,
    ], { windowsHide: true, timeout: 180000, maxBuffer: 1024 * 1024 })
    const files = fs.readdirSync(output)
      .filter((file) => /^slide-\d{4}\.png$/i.test(file))
      .sort()
    if (!files.length || files.length > 200) throw new Error('PPTX 沒有可用投影片，或超過 200 頁上限。')
    for (const file of files) {
      const asset = saveAsset(fs.readFileSync(path.join(output, file)), 'image/png', file)
      savedIds.push(asset.id)
    }
    const original = saveAsset(buffer, 'application/vnd.openxmlformats-officedocument.presentationml.presentation', name)
    savedIds.push(original.id)
    sendJson(res, 200, { slideAssetIds: savedIds.slice(0, -1), pptxAssetId: original.id, count: files.length })
  } catch (error) {
    for (const id of savedIds) deleteAssetFile(id)
    const detail = error instanceof Error ? error.message : String(error)
    sendJson(res, 500, { error: `PPTX 轉換失敗。請確認本機已安裝並啟用 PowerPoint，或改用圖片匯入。${detail}` })
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }) } catch { /* PowerPoint 暫時佔用檔案時由系統清理臨時目錄 */ }
  }
}
