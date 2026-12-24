import { useEffect, useMemo, useState } from 'react'
import { prizeLimit, useStore } from '../store/useStore'
import { ORDER_LABELS, type RelayPlan } from '../store/relay'
import { previewRelay } from '../lib/api'
import { flushPersistenceNow } from '../lib/persist'
import { giftLabel } from '../lib/gifts'
import { listZones, NO_ZONE, zoneLabel } from '../lib/zones'
import { useUsedCounts } from '../hooks/useLottery'
import type { RelayConfig, RelayOrder } from '../store/types'
import { Field } from './ui'

const ORDERS: { key: RelayOrder; text: string }[] = [
  { key: 'relay', text: '先抽出第一位；他抽完獎品後，再抽出下一位，一直接下去。' },
  { key: 'list', text: '不抽人，依名單管理裡的順序一位一位上台抽獎品。' },
  { key: 'shuffle', text: '第一抽先把全部的人隨機排好順序，之後照這個順序上台抽獎品。' },
]
/** 下拉選單用的「不分區」；分區名稱不會含換行，不會和真正的分區撞名 */
const ALL = '\n'

/**
 * 一場接力抽獎的設定：出場順序、參加分區、放進來抽的獎項，並試算人數與份數。
 * 「接力抽獎」頁與「流程編排」的接力環節共用。
 */
export function RelayConfigFields({
  value,
  onChange,
  onPlan,
  prizeNote,
  inFlow = false,
}: {
  value: RelayConfig
  onChange: (value: RelayConfig) => void
  onPlan?: (plan: RelayPlan | null) => void
  /** 某個獎項需要特別提醒的事，例如同時排在其他環節 */
  prizeNote?: (prizeId: string) => string
  /** 流程環節：出場順序由「抽法」選單決定，這裡不重複顯示 */
  inFlow?: boolean
}) {
  const people = useStore((s) => s.people)
  const prizes = useStore((s) => s.prizes)
  const records = useStore((s) => s.records)
  const draw = useStore((s) => s.draw)
  const used = useUsedCounts()
  const definedZones = useStore((s) => s.roster.zones)
  const zones = useMemo(() => listZones(people, prizes, definedZones), [people, prizes, definedZones])
  const { order, zone, prizeIds } = value

  const [plan, setPlan] = useState<RelayPlan | null>(null)
  useEffect(() => {
    let stale = false
    void flushPersistenceNow()
      .then(() => previewRelay({ zone, prizeIds }))
      .then((result) => {
        if (stale) return
        setPlan(result)
        onPlan?.(result)
      })
    return () => { stale = true }
    // onPlan 只是回報結果，不需要因它改變而重算
  }, [zone, prizeIds, people, prizes, records, draw])

  return (
    <>
      {!inFlow && <div className="field">
        <span>出場順序</span>
        <div className="relay-orders">
          {ORDERS.map((o) => (
            <button key={o.key} type="button" aria-pressed={order === o.key} className={order === o.key ? 'active' : ''} onClick={() => onChange({ ...value, order: o.key })}>
              <strong>{ORDER_LABELS[o.key]}</strong>
              <small>{o.text}</small>
            </button>
          ))}
        </div>
      </div>}
      <Field label="參加的分區">
        <select aria-label="參加的分區" value={zone ?? ALL} onChange={(e) => onChange({ ...value, zone: e.target.value === ALL ? null : e.target.value })} style={{ maxWidth: 320 }}>
          <option value={ALL}>不分區（全部的人）</option>
          {zone !== null && !zones.includes(zone) && <option value={zone}>{zoneLabel(zone)}（名單中已沒有人）</option>}
          {zones.filter((z) => z !== NO_ZONE || zones.length > 1).map((z) => <option key={z} value={z}>{zoneLabel(z)}</option>)}
        </select>
      </Field>
      <div className="field">
        <span>放進來抽的獎項</span>
        <div className="relay-prizes">
          {prizes.map((p) => {
            const picked = prizeIds.includes(p.id)
            const note = picked ? prizeNote?.(p.id) : ''
            return (
              <label key={p.id}>
                <input
                  type="checkbox"
                  checked={picked}
                  onChange={() => onChange({ ...value, prizeIds: picked ? prizeIds.filter((id) => id !== p.id) : [...prizeIds, p.id] })}
                />
                <span><strong>{p.name}</strong> {giftLabel(p)}{note && <em className="gift-warn"> {note}</em>}</span>
                <small>剩 {Math.max(0, prizeLimit(p) - (used[p.id] ?? 0))} 份</small>
              </label>
            )
          })}
        </div>
        <span className="hint">
          勾選的獎品會混在一起抽，每一份機會相同，份數多的比較容易抽到。{inFlow ? '勾選其他獎項會把它併進這一場，原本單獨的環節會移除；取消勾選就會恢復。' : '特等獎、一等獎預設不勾。'}
        </span>
      </div>
      {plan && (
        <p className="gift-note" role="status">
          可上台 <b>{plan.people}</b> 人，獎品 <b>{plan.gifts}</b> 份。
          {!prizeIds.length && <span className="gift-warn"> 還沒勾選獎項。</span>}
          {prizeIds.length > 0 && plan.members > plan.people && ` 名單共 ${plan.members} 人，其中 ${plan.members - plan.people} 人已中獎或沒有可抽的獎項，不會上台。`}
          {plan.people > plan.gifts && plan.gifts > 0 && <span className="gift-warn"> 獎品不夠每人一份，最後 {plan.people - plan.gifts} 人輪不到。</span>}
          {plan.people < plan.gifts && plan.people > 0 && <span className="gift-warn"> 人比獎品少，會剩下 {plan.gifts - plan.people} 份。</span>}
        </p>
      )}
    </>
  )
}
