import type { RosterSettings, VoidedRecord } from '../store/types'
import { Section } from './ui'

type Props = {
  voided: readonly VoidedRecord[]
  roster: Pick<RosterSettings, 'hasId' | 'hasDept'>
}

/** 已作廢的中獎記錄：不計入名額與中獎次數，留著備查 */
export function VoidedList({ voided, roster }: Props) {
  if (!voided.length) return null
  const identityHeader = [roster.hasDept && '部門', roster.hasId && '工號'].filter(Boolean).join(' / ')

  return (
    <Section title="已作廢的記錄" sub={`共 ${voided.length} 筆 · 不計入名額與中獎次數，匯出時列在最後並標明`}>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>姓名</th>
              {identityHeader && <th>{identityHeader}</th>}
              <th>獎項</th>
              <th>獎品</th>
              <th>場次</th>
              <th>作廢時間</th>
              <th>作廢後</th>
            </tr>
          </thead>
          <tbody>
            {[...voided].reverse().map((r) => (
              <tr key={r.id}>
                <td>{r.person.name}</td>
                {identityHeader && (
                  <td style={{ color: 'var(--muted)' }}>
                    {[roster.hasDept && (r.person.dept || '—'), roster.hasId && r.person.id].filter(Boolean).join(' / ')}
                  </td>
                )}
                <td>
                  <span className="badge badge-plain">{r.prizeName}</span>
                </td>
                <td style={{ color: 'var(--muted)' }}>{r.gift}</td>
                <td style={{ color: 'var(--muted)' }}>{r.relayTitle ?? '一般抽獎'}</td>
                <td style={{ color: 'var(--muted-dim)', fontSize: 13 }}>{new Date(r.voidedAt).toLocaleString('zh-TW')}</td>
                <td style={{ color: 'var(--muted)' }}>{r.personRemoved ? '移出名單' : '放回抽獎池'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}
