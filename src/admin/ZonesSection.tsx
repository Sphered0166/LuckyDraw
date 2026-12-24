import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { drawPool, prizeLimit, usedCount, useStore } from '../store/useStore'
import { eligiblePeople, listZones, togglePrizeZone, zoneLabel, zonesOf } from '../lib/zones'
import { toast, toastError } from '../components/Toast'
import { Section } from './ui'

export function ZonesSection() {
  const people = useStore((s) => s.people)
  const prizes = useStore((s) => s.prizes)
  const records = useStore((s) => s.records)
  const draw = useStore((s) => s.draw)
  const setPrizeZones = useStore((s) => s.setPrizeZones)
  const definedZones = useStore((s) => s.roster.zones)

  const zones = useMemo(() => listZones(people, prizes, definedZones), [people, prizes, definedZones])
  const headcount = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of people) {
      for (const z of zonesOf(p).length ? zonesOf(p) : ['']) map.set(z, (map.get(z) ?? 0) + 1)
    }
    return map
  }, [people])
  const rows = useMemo(() => {
    const data = { people, prizes, records, draw }
    return prizes.map((prize) => ({
      prize,
      eligible: eligiblePeople(people, prize).length,
      pool: drawPool(data, prize).length,
      remaining: Math.max(0, prizeLimit(prize) - usedCount(data, prize.id)),
    }))
  }, [people, prizes, records, draw])

  const hasZones = zones.some(Boolean)
  const multiZone = useMemo(() => people.filter((p) => zonesOf(p).length > 1).length, [people])
  /** 有資格參加每一個獎項的人：允許重複中獎時，最可能一人連中多獎 */
  const inEveryPrize = useMemo(
    () => people.filter((p) => prizes.every((prize) => eligiblePeople([p], prize).length)).length,
    [people, prizes],
  )

  return (
    <>
      <Section title="哪些分區可以抽哪些獎項" sub="勾選後立即生效">
        {!hasZones ? (
          <p className="empty">
            還沒有分區。請先到 <Link to="/admin/people">名單管理</Link> 的「名單設定」新增分區，例如「資深」「新人」，再回來設定。
          </p>
        ) : (
          <>
            <p className="gift-note" style={{ marginBottom: 14 }}>
              每一列是一個獎項，勾選可以參加的分區；沒勾的分區不會被抽中，名字也不會出現在該獎項的滾動畫面上。
              不分區＝所有分區合併。同時屬於多個分區的人只算一次，中獎機會不會加倍
              {multiZone > 0 && `（目前有 ${multiZone} 人屬於多個分區，全部合併共 ${people.length} 人）`}。
              限定過分區的獎項，之後新增的分區預設不能參加，需要再來勾選。
            </p>
            <div className="table-wrap" style={{ maxHeight: 'none' }}>
              <table className="zone-table">
                <thead>
                  <tr>
                    <th>獎項</th>
                    {zones.map((zone) => (
                      <th key={zone} className="zone-cell">
                        {zoneLabel(zone)}
                        <small>{headcount.get(zone) ?? 0} 人</small>
                      </th>
                    ))}
                    <th>可參加</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ prize, eligible, pool, remaining }) => (
                    <tr key={prize.id}>
                      <td>{prize.name}</td>
                      {zones.map((zone) => (
                        <td key={zone} className="zone-cell">
                          <input
                            type="checkbox"
                            aria-label={`${prize.name} 開放 ${zoneLabel(zone)}`}
                            checked={!prize.zones || prize.zones.includes(zone)}
                            onChange={() => {
                              const next = togglePrizeZone(prize, zone, zones)
                              if (next === null) toastError(`「${prize.name}」至少要保留一個分區`)
                              else setPrizeZones(prize.id, next)
                            }}
                          />
                        </td>
                      ))}
                      <td>
                        {eligible} 人
                        {pool < remaining && (
                          <div className="gift-warn">
                            還有 {remaining} 個名額，但目前只有 {pool} 人可抽
                          </div>
                        )}
                      </td>
                      <td>
                        {prize.zones ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              setPrizeZones(prize.id, undefined)
                              toast(`「${prize.name}」已改為不分區`)
                            }}
                          >
                            改為不分區
                          </button>
                        ) : (
                          <span className="badge badge-plain">不分區</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Section>

      <Section title="安排獎項時請留意" sub="TIPS">
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, color: 'var(--muted)', lineHeight: 2 }}>
          <li>
            {draw.maxWinsPerPerson > 1
              ? `目前每人最多可中獎 ${draw.maxWinsPerPerson} 次（跨分區、跨獎項合計）。有 ${inEveryPrize} 人有資格參加全部 ${prizes.length} 個獎項，可能一人連中多獎；要避免，請到「抽獎規則」把每人最多中獎次數改為 1。`
              : '目前每人只能中獎一次：先抽小獎時中獎的人，就不能再抽後面的大獎，即使他的分區有資格。'}
          </li>
          <li>想保留某個分區抽大獎的機會，可以不讓它參加小獎，或先抽大獎。</li>
          <li>大螢幕不會顯示分區名稱，但「參與抽獎」的人數會隨獎項改變。</li>
        </ul>
      </Section>
    </>
  )
}
