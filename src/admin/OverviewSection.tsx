import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useStore, roundCount, winnerIds, prizeLimit } from '../store/useStore'
import { useLive } from '../store/live'
import { usePool } from '../hooks/useLottery'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { BinaryFileError, readTextFile } from '../lib/encoding'
import { giftLabel } from '../lib/gifts'
import { Section } from './ui'
import { UpdateCard } from './UpdateCard'

export function OverviewSection({ go }: { go: (key: string) => void }) {
  const people = useStore((s) => s.people)
  const records = useStore((s) => s.records)
  const prizes = useStore((s) => s.prizes)
  const pool = usePool(null)
  const peers = useLive((s) => s.peers)

  const [copyHint, setCopyHint] = useState(false)

  const quota = useMemo(() => prizes.reduce((sum, p) => sum + prizeLimit(p), 0), [prizes])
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
  const fileRef = useRef<HTMLInputElement>(null)
  const [askReset, setAskReset] = useState(false)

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
    try {
      // 同樣不能直接用 file.text()：備份被記事本另存為 ANSI 時同樣會亂碼
      const { text } = await readTextFile(file)
      importBackup(JSON.parse(text))
      resetLive()
      toast('備份已匯入')
    } catch (err) {
      toastError(err instanceof BinaryFileError ? `${err.format} 不是備份檔案` : '備份檔案解析失敗')
    }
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
      <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', lineHeight: 1.9 }}>
        所有名單、獎項與中獎記錄都儲存在瀏覽器本地（localStorage），音訊與背景圖儲存在 IndexedDB。
        <br />
        更換電腦或清理瀏覽器資料前，請先匯出備份。
        <br />
        <b style={{ color: 'var(--gold)' }}>建議在活動開始前匯出一份備份</b>，萬一現場出問題可以直接恢復。
      </p>

      <ConfirmDialog
        open={askReset}
        danger
        title="恢復初始狀態？"
        message="將清空全部名單、獎項配置、中獎記錄與所有設定，並恢復為示範資料。此操作無法復原，請務必先匯出備份。"
        confirmText="確認恢復"
        onConfirm={() => {
          resetAll()
          resetLive()
          setAskReset(false)
          toast('已恢復初始狀態')
        }}
        onCancel={() => setAskReset(false)}
      />
    </Section>
  )
}
