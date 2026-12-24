import { useMemo, useState } from 'react'
import { useStore, roundCount } from '../store/useStore'
import { useLive } from '../store/live'
import { recordsToCsv, saveCsv } from '../lib/csv'
import { toast } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Section } from './ui'

export function RecordsSection() {
  const records = useStore((s) => s.records)
  const prizes = useStore((s) => s.prizes)
  const clearRecords = useStore((s) => s.clearRecords)
  const roster = useStore((s) => s.roster)
  const identityHeader = [roster.hasDept && '部門', roster.hasId && '工號'].filter(Boolean).join(' / ')
  const resetLive = useLive((s) => s.resetLive)

  const [filter, setFilter] = useState('all')
  const [relay, setRelay] = useState('all')
  const [query, setQuery] = useState('')
  const [askClear, setAskClear] = useState(false)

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

  return (
    <>
      <Section
        title="中獎記錄"
        sub={`共 ${records.length} 位幸運得主 · ${roundCount(records)} 輪抽獎`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={!records.length}
              onClick={() => {
                saveCsv(recordsToCsv(records, roster), '年會中獎名單.csv')
                toast('已匯出中獎名單 CSV')
              }}
            >
              ↓ 匯出中獎名單
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={!records.length}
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
            顯示 {filtered.length} 條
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
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={identityHeader ? 6 : 5} className="empty">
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <ConfirmDialog
        open={askClear}
        danger
        title="清空中獎記錄？"
        message={`將刪除全部 ${records.length} 條中獎記錄，所有已中獎人員會重新回到抽獎池。此操作無法復原，建議先匯出備份。`}
        confirmText="清空記錄"
        onConfirm={() => {
          clearRecords()
          resetLive()
          setAskClear(false)
          toast('中獎記錄已清空')
        }}
        onCancel={() => setAskClear(false)}
      />
    </>
  )
}
