import { useMemo, useState } from 'react'
import { useStore, roundCount } from '../store/useStore'
import { useLive } from '../store/live'
import { recordsToCsv, saveCsv } from '../lib/csv'
import { activeFlowStep } from '../lib/flow'
import { returnToStage } from '../lib/flowCue'
import { cueRedraw } from '../lib/redrawCue'
import { roundMates } from '../lib/voidPlan'
import { currentRecords } from '../lib/recordView'
import { requestVoid } from '../lib/voidRequest'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import type { WinRecord } from '../store/types'
import { Section } from './ui'
import { VoidRecordDialog, type VoidChoice } from './VoidRecordDialog'
import { VoidedList } from './VoidedList'
import { RecordDownloads } from './RecordDownloads'

export function RecordsSection() {
  const savedRecords = useStore((s) => s.records)
  const savedVoided = useStore((s) => s.voided)
  const prizes = useStore((s) => s.prizes)
  const people = useStore((s) => s.people)
  // 記錄存的是抽出當下的名稱：獎項改名、姓名或部門修正之後，這一頁與匯出的名單顯示現在的
  const records = useMemo(() => currentRecords(savedRecords, { people, prizes }), [savedRecords, people, prizes])
  const voided = useMemo(() => currentRecords(savedVoided, { people, prizes }), [savedVoided, people, prizes])
  const clearRecords = useStore((s) => s.clearRecords)
  const roster = useStore((s) => s.roster)
  const identityHeader = [roster.hasDept && '部門', roster.hasId && '工號'].filter(Boolean).join(' / ')
  const resetLive = useLive((s) => s.resetLive)

  const [filter, setFilter] = useState('all')
  const [relay, setRelay] = useState('all')
  const [query, setQuery] = useState('')
  const [askClear, setAskClear] = useState(false)
  /** 等待確認作廢的記錄 */
  const [voiding, setVoiding] = useState<WinRecord | null>(null)
  const [busy, setBusy] = useState(false)

  /** 有哪些接力抽獎場次，以及各場人數 */
  const relays = useMemo(() => {
    const map = new Map<string, { title: string; count: number }>()
    for (const r of records) {
      if (!r.relayId) continue
      const item = map.get(r.relayId) ?? { title: r.relayTitle || '接力抽獎', count: 0 }
      item.count += 1
      map.set(r.relayId, item)
    }
    return [...map]
  }, [records])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return [...records]
      .reverse()
      .filter((r) => filter === 'all' || r.prizeId === filter)
      .filter((r) => relay === 'all' || (r.relayId ?? '') === relay)
      .filter((r) => !q || `${r.person.name}${roster.hasDept ? r.person.dept : ''}${roster.hasId ? r.person.id : ''}${r.prizeName}${r.gift}`.toLowerCase().includes(q))
  }, [records, filter, relay, query, roster])

  // 別台裝置可能已經把它作廢：對話框只在記錄還在時顯示
  const target = voiding && records.find((r) => r.id === voiding.id)

  const voidRecord = async (record: WinRecord, choice: VoidChoice) => {
    setBusy(true)
    try {
      const mates = choice.wholeRound ? roundMates(useStore.getState().records, record.id) : []
      const ids = mates.length ? mates.map((r) => r.id) : [record.id]
      const res = await requestVoid(ids, { removePeople: choice.removePeople, redraw: choice.redraw })
      if (!res.ok) {
        toastError(res.reason)
        return
      }
      setVoiding(null)
      const summary = `已作廢 ${res.done.length} 筆${res.removedPeople ? `，${res.removedPeople} 人移出名單` : ''}`
      if (!choice.redraw) {
        toast(`${summary}，「${record.prizeName}」的名額已退回`)
        return
      }
      const cue = await cueRedraw(res.done)
      if (!cue) toastError(`${summary}，名額已退回。沒有自動切到「${record.prizeName}」，請自行選擇獎項重抽`)
      else if (cue.kind === 'relay-finished') toastError(`${summary}，名額已退回。「${cue.title}」沒有還能上台的人，沒有切換畫面`)
      else if (cue.kind === 'relay') toast(`${summary}。已回到「${cue.title}」，由下一位接著抽`)
      else if (cue.count === 0) toastError(`${summary}，名額已退回。大螢幕已切到「${cue.title}」，但名單裡目前沒有可以抽的人`)
      else toast(`${summary}。大螢幕已切到「${cue.title}」，按開始重抽 ${cue.count} 位`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Section
        title="中獎記錄"
        sub={`共 ${records.length} 位幸運得主 · ${roundCount(records)} 輪抽獎${voided.length ? ` · 已作廢 ${voided.length} 筆` : ''}`}
        actions={
          <>
            <RecordDownloads />
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={!records.length && !voided.length}
              onClick={() => {
                saveCsv(recordsToCsv(records, roster, voided), '年會中獎名單.csv')
                toast('已匯出中獎名單 CSV')
              }}
            >
              ↓ CSV
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={!records.length && !voided.length}
              onClick={() => setAskClear(true)}
            >
              清空記錄
            </button>
          </>
        }
      >
        <div className="row" style={{ marginBottom: 14 }}>
          <select value={filter} onChange={(e) => setFilter(e.target.value)} style={{ maxWidth: 200 }}>
            <option value="all">全部獎項</option>
            {prizes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {relays.length > 0 && (
            <select aria-label="場次" value={relay} onChange={(e) => setRelay(e.target.value)} style={{ maxWidth: 260 }}>
              <option value="all">全部場次</option>
              <option value="">一般抽獎</option>
              {relays.map(([id, item]) => <option key={id} value={id}>{item.title}（{item.count} 人）</option>)}
            </select>
          )}
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`搜尋${['姓名', roster.hasDept && '部門', roster.hasId && '工號', '獎品'].filter(Boolean).join(' / ')}`}
            style={{ maxWidth: 300 }}
          />
          <span style={{ fontSize: 12.5, color: 'var(--muted-dim)' }}>
            顯示 {filtered.length} 條 · 得主不在場或抽錯時，按該列的「作廢」退回名額重抽
          </span>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>姓名</th>
                {identityHeader && <th>{identityHeader}</th>}
                <th>獎項</th>
                <th>獎品</th>
                <th>場次</th>
                <th>抽獎時間</th>
                <th style={{ width: 80 }} />
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={identityHeader ? 7 : 6} className="empty">
                    {records.length ? '沒有符合的記錄' : '還沒有中獎記錄，去控制台開啟第一輪幸運吧'}
                  </td>
                </tr>
              )}
              {filtered.map((r) => (
                <tr key={r.id}>
                  <td>{r.person.name}</td>
                  {identityHeader && (
                    <td style={{ color: 'var(--muted)' }}>
                      {[roster.hasDept && (r.person.dept || '—'), roster.hasId && r.person.id].filter(Boolean).join(' / ')}
                    </td>
                  )}
                  <td>
                    <span className="badge">{r.prizeName}</span>
                  </td>
                  <td style={{ color: 'var(--muted)' }}>{r.gift}</td>
                  <td style={{ color: 'var(--muted)' }}>{r.relayTitle ?? '一般抽獎'}</td>
                  <td style={{ color: 'var(--muted-dim)', fontSize: 13 }}>
                    {new Date(r.time).toLocaleString('zh-TW')}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`作廢 ${r.person.name} 的${r.prizeName}`}
                      disabled={busy}
                      onClick={() => setVoiding(r)}
                    >
                      作廢
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <VoidedList voided={voided} roster={roster} />

      {target && (
        <VoidRecordDialog
          key={target.id}
          record={target}
          roundSize={roundMates(records, target.id).length}
          otherWins={records.filter((r) => r.person.id === target.person.id && r.id !== target.id).length}
          busy={busy}
          onConfirm={(choice) => void voidRecord(target, choice)}
          onCancel={() => setVoiding(null)}
        />
      )}

      <ConfirmDialog
        open={askClear}
        danger
        title="清空中獎記錄？"
        message={`將刪除全部 ${records.length} 條中獎記錄${voided.length ? `與 ${voided.length} 筆作廢記錄` : ''}，所有已中獎人員會重新回到抽獎池。此操作無法復原，建議先匯出備份。`}
        confirmText="清空記錄"
        onConfirm={() => {
          const before = activeFlowStep(useStore.getState().flow)
          clearRecords()
          resetLive()
          void returnToStage(before)
          setAskClear(false)
          toast('中獎記錄已清空')
        }}
        onCancel={() => setAskClear(false)}
      />
    </>
  )
}
