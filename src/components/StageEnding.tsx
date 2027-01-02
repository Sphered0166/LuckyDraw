import { useMemo } from 'react'
import { useCurrentRecords } from '../hooks/useLottery'
import { useStore } from '../store/useStore'

/** 每個獎項最多列幾個名字，其餘寫成「等 N 人」 */
const NAME_LIMIT = 24

/** 流程最後一步：抽獎結束頁。感謝詞加上各獎項的得主 */
export function StageEnding({ title }: { title: string }) {
  const prizes = useStore((s) => s.prizes)
  const records = useCurrentRecords()
  const groups = useMemo(
    () => prizes
      .map((prize) => ({ prize, names: records.filter((r) => r.prizeId === prize.id).map((r) => r.person.name) }))
      .filter((group) => group.names.length > 0),
    [prizes, records],
  )
  return (
    <section className="stage-ending">
      <span className="stage-ending-mark" aria-hidden="true">✦</span>
      <h2>{title}</h2>
      <p>{records.length ? `恭喜 ${records.length} 位幸運得主，感謝大家的參與` : '感謝大家的參與'}</p>
      {groups.length > 0 && (
        <ul className="stage-ending-prizes" data-many={groups.length > 6 ? 'true' : undefined}>
          {groups.map(({ prize, names }) => (
            <li key={prize.id}>
              <strong>{prize.name}<small>{names.length} 位</small></strong>
              <span>{names.slice(0, NAME_LIMIT).join('、')}{names.length > NAME_LIMIT && ` 等 ${names.length} 人`}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
