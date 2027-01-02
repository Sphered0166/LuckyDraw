import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useStore, roundCount, winnerIds, prizeLimit } from '../store/useStore'
import { useLive } from '../store/live'
import { resetRelaySessions } from '../store/relay'
import { usePool } from '../hooks/useLottery'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { BinaryFileError, readTextFile } from '../lib/encoding'
import { missingAssetFiles } from '../lib/api'
import { backupAssetIds, checkBackup, type BackupCheck } from '../lib/backup'
import { reloadFromSource, useStorage } from '../lib/persist'
import { activeFlowStep } from '../lib/flow'
import { returnToStage } from '../lib/flowCue'
import { giftLabel } from '../lib/gifts'
import type { FlowStep } from '../store/types'
import { isSamplePerson } from '../lib/sampleRoster'
import { Section } from './ui'
import { UpdateCard } from './UpdateCard'
import { QuickImportCard } from './QuickImportCard'

export function OverviewSection({ go }: { go: (key: string) => void }) {
  const people = useStore((s) => s.people)
  const records = useStore((s) => s.records)
  const prizes = useStore((s) => s.prizes)
  const pool = usePool(null)
  const peers = useLive((s) => s.peers)

  const [copyHint, setCopyHint] = useState(false)

  const quota = useMemo(() => prizes.reduce((sum, p) => sum + prizeLimit(p), 0), [prizes])
  const sampleCount = useMemo(() => people.filter(isSamplePerson).length, [people])
  const winners = useMemo(() => winnerIds(records).size, [records])

  const stageUrl = `${window.location.origin}${window.location.pathname}#/stage`

  return (
    <>
      <div className="notice">
        <span>✦</span>
        <div>
          <strong>大螢幕與管理端已拆成獨立路由。</strong>
          <br />
          管理端修改名單 / 獎項 / 設定後大螢幕會即時同步；這裡的「抽獎控制台」可以直接遠端控制大螢幕開始與停止。
          正式活動時請把大螢幕單獨開在一個視窗並全螢幕，位址是：<br />
          <span className="code-line">{stageUrl}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ marginLeft: 8 }}
            onClick={() => {
              void navigator.clipboard?.writeText(stageUrl)
              setCopyHint(true)
              setTimeout(() => setCopyHint(false), 1600)
            }}
          >
            {copyHint ? '已複製 ✓' : '複製位址'}
          </button>
        </div>
      </div>

      {sampleCount > 0 && (
        <div className="notice" role="status">
          <span>✦</span>
          <div>
            <strong>名單裡有 {sampleCount} 位示範資料。</strong>
            正式抽獎前請到「名單管理」匯入正式名單並移除示範資料，否則會被抽到。
            <button type="button" className="btn btn-outline btn-sm" style={{ marginLeft: 8 }} onClick={() => go('people')}>
              前往名單管理
            </button>
          </div>
        </div>
      )}

      <Section title="總體進度" sub="OVERVIEW">
        <dl className="stat-grid">
          <div className="stat">
            <dt>參與人數</dt>
            <dd>{people.length}</dd>
          </div>
          <div className="stat">
            <dt>可抽獎人數</dt>
            <dd>
              {pool.length}
              <small>/ {people.length}</small>
            </dd>
          </div>
          <div className="stat">
            <dt>已中獎</dt>
            <dd>{winners}</dd>
          </div>
          <div className="stat">
            <dt>可抽名額</dt>
            <dd>{quota}</dd>
          </div>
          <div className="stat">
            <dt>已開獎輪次</dt>
            <dd>{roundCount(records)}</dd>
          </div>
          <div className="stat">
            <dt>大螢幕連線</dt>
            <dd style={{ fontSize: 20 }}>
              {peers.some((p) => p.role === 'stage') ? '已連線' : '未連線'}
            </dd>
          </div>
        </dl>
      </Section>

      <Section title="各獎項進度" sub="PRIZES">
        <div className="table-wrap" style={{ maxHeight: 'none' }}>
          <table>
            <thead>
              <tr>
                <th>獎項</th>
                <th>獎品</th>
                <th>已抽 / 名額</th>
                <th>剩餘</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {prizes.map((p) => {
                const used = records.filter((r) => r.prizeId === p.id).length
                const done = used >= prizeLimit(p)
                return (
                  <tr key={p.id}>
                    <td>{p.name}</td>
                    <td style={{ color: 'var(--muted)' }}>{giftLabel(p)}</td>
                    <td>
                      {used} / {prizeLimit(p)}
                    </td>
                    <td>
                      <span className={done ? 'badge badge-plain' : 'badge'}>
                        {done ? '已抽滿' : `剩 ${Math.max(0, prizeLimit(p) - used)}`}
                      </span>
                    </td>
                    <td>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => go('console')}>
                        去抽獎 →
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="快速入口" sub="SHORTCUT">
        <div className="row">
          <button type="button" className="btn btn-outline" onClick={() => go('people')}>
            ▤ 匯入名單
          </button>
          <button type="button" className="btn btn-outline" onClick={() => go('prizes')}>
            ♔ 設定獎項
          </button>
          <button type="button" className="btn btn-outline" onClick={() => go('audio')}>
            ♫ 聲音設定
          </button>
          <button type="button" className="btn btn-outline" onClick={() => go('appearance')}>
            ◐ 大螢幕外觀
          </button>
          <button type="button" className="btn btn-outline" onClick={() => go('records')}>
            ✓ 中獎記錄
          </button>
          <button type="button" className="btn btn-outline" onClick={() => go('remote')}>
            ◉ 手機掃碼遙控
          </button>
          <Link className="btn btn-primary" to="/stage" target="_blank" rel="noreferrer">
            ⛶ 開啟大螢幕
          </Link>
        </div>
      </Section>

      <QuickImportCard />

      <SystemCard />
      <UpdateCard />
    </>
  )
}

/** 資料備份與重設 —— 年會前建議先匯出一份 */
function SystemCard() {
  const exportData = useStore((s) => s.exportData)
  const importBackup = useStore((s) => s.importBackup)
  const resetAll = useStore((s) => s.resetAll)
  const resetLive = useLive((s) => s.resetLive)
  const mode = useStorage((s) => s.mode)
  const fileRef = useRef<HTMLInputElement>(null)
  const [askReset, setAskReset] = useState(false)
  /** 已通過檢查、等使用者確認要不要匯入的備份 */
  const [pending, setPending] = useState<Extract<BackupCheck, { ok: true }> | null>(null)
  /** 剛匯入的備份用到、但這台電腦沒有的檔案數；'unknown' 是沒辦法確認 */
  const [missingFiles, setMissingFiles] = useState<number | 'unknown'>(0)

  const handleExport = () => {
    const data = exportData()
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = `年會抽獎備份-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast('已匯出備份檔案')
  }

  const handleImport = async (file: File | undefined) => {
    if (!file) return
    let parsed: unknown
    try {
      // 同樣不能直接用 file.text()：備份被記事本另存為 ANSI 時同樣會亂碼
      const { text } = await readTextFile(file)
      parsed = JSON.parse(text)
    } catch (err) {
      toastError(err instanceof BinaryFileError ? `${err.format} 不是備份檔案` : '這個檔案的內容不是備份檔的格式，沒有匯入')
      return
    }
    // 匯入會取代全部資料：先確認真的是備份，再讓使用者看過內容才動手
    const checked = checkBackup(parsed)
    if (checked.ok) setPending(checked)
    else toastError(checked.reason)
  }

  const applyBackup = async ({ data }: Extract<BackupCheck, { ok: true }>) => {
    setPending(null)
    setMissingFiles(0)
    let before: FlowStep | null
    try {
      // 先對齊資料檔再匯入：這個視窗的中獎記錄如果比資料檔少（別台剛抽出、還沒同步過來），
      // 存檔時會被當成「新增記錄」而和那幾筆合併，不是整份取代
      if (mode === 'json') await reloadFromSource()
      before = activeFlowStep(useStore.getState().flow)
      importBackup(data)
    } catch (error) {
      toastError(`備份匯入失敗：${error instanceof Error ? error.message : '內容無法套用'}`)
      return
    }
    resetLive()
    // 接力抽獎的場次是照原本的名單與獎項排的，換了資料就不能接著用
    const { saved, reason } = await resetRelaySessions()
    if (!saved) {
      // 資料檔還是舊的：這時說「已匯入」就錯了
      toastError(`備份已套用到這個視窗，但還沒寫入資料檔：${reason}。程式會繼續重試，成功前請不要關閉視窗；接力抽獎的進度還沒清除`)
      return
    }
    await returnToStage(before)
    // 備份檔不含上傳的檔案：換了電腦時要讓使用者知道缺了哪些，不要等到現場才發現背景或影片是空的
    const missing = mode === 'json' ? await missingAssetFiles(backupAssetIds(data)) : []
    setMissingFiles(missing === null ? 'unknown' : missing.length)
    toast('備份已匯入')
  }

  const applyReset = async () => {
    setAskReset(false)
    setMissingFiles(0)
    resetAll()
    resetLive()
    const { saved, reason } = await resetRelaySessions()
    if (saved) toast('已恢復初始狀態')
    else toastError(`這個視窗已恢復初始狀態，但還沒寫入資料檔：${reason}。程式會繼續重試，成功前請不要關閉視窗；接力抽獎的進度還沒清除`)
  }

  return (
    <Section
      title="資料與備份"
      sub="BACKUP"
      actions={
        <>
          <button type="button" className="btn btn-outline btn-sm" onClick={handleExport}>
            ↑ 匯出備份
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => fileRef.current?.click()}>
            ↓ 匯入備份
          </button>
          <button type="button" className="btn btn-danger btn-sm" onClick={() => setAskReset(true)}>
            恢復初始狀態
          </button>
        </>
      }
    >
      <input
        ref={fileRef}
        type="file"
        accept="application/json"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleImport(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {missingFiles === 'unknown' && (
        <div className="notice" role="status" style={{ marginBottom: 12 }}>
          備份已匯入，但沒能確認它用到的背景圖、音樂、獎項影片與簡報頁是否都在這台電腦上。
          備份檔不含這些檔案，請到各自的設定頁看一下有沒有缺。
        </div>
      )}
      {typeof missingFiles === 'number' && missingFiles > 0 && (
        <div className="notice" role="status" style={{ marginBottom: 12 }}>
          剛匯入的備份用到 {missingFiles} 個這台電腦沒有的檔案（背景圖、音樂、獎項影片或簡報頁）。
          備份檔不含這些檔案，請到各自的設定頁重新上傳，或把原本那台電腦資料目錄裡的 assets 資料夾複製過來。
        </div>
      )}
      <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', lineHeight: 1.9 }}>
        {mode === 'json' ? (
          <>
            名單、獎項、中獎記錄與所有設定都存在這台電腦的資料目錄（桌面版可從選單「視窗 → 開啟資料目錄」開啟）。
            <br />
            備份檔包含上面這些資料，<b>不含</b>上傳的背景圖、音樂、獎項影片與簡報檔，也不含接力抽獎的進度；
            換電腦時請連同資料目錄裡的 assets 資料夾一起複製。
          </>
        ) : (
          <>
            目前沒有連上本機服務，名單、獎項與中獎記錄暫存在瀏覽器（localStorage），音訊與背景圖存在 IndexedDB。
            <br />
            更換電腦或清理瀏覽器資料前，請先匯出備份。
          </>
        )}
        <br />
        <b style={{ color: 'var(--gold)' }}>建議在活動開始前匯出一份備份</b>，萬一現場出問題可以直接恢復。匯入備份會取代目前全部的資料。
      </p>

      <ConfirmDialog
        open={!!pending}
        danger
        title="用這份備份取代目前的資料？"
        message={pending
          ? `備份裡有 ${pending.summary.people} 人、${pending.summary.prizes} 個獎項、${pending.summary.records} 筆中獎記錄${pending.summary.voided ? `（另有 ${pending.summary.voided} 筆已作廢）` : ''}。目前的名單、獎項、中獎記錄與設定都會被取代，接力抽獎的進度會清掉。此操作無法復原，建議先按「匯出備份」留一份目前的資料。`
          : ''}
        confirmText="匯入備份"
        onConfirm={() => pending && void applyBackup(pending)}
        onCancel={() => setPending(null)}
      />

      <ConfirmDialog
        open={askReset}
        danger
        title="恢復初始狀態？"
        message="將清空全部名單、獎項配置、中獎記錄與所有設定，並恢復為示範資料。此操作無法復原，請務必先匯出備份。"
        confirmText="確認恢復"
        onConfirm={() => void applyReset()}
        onCancel={() => setAskReset(false)}
      />
    </Section>
  )
}
