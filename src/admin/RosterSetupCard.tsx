import { useMemo, useState, type FormEvent } from 'react'
import { useStore } from '../store/useStore'
import { freshRelaySessions, renameRelayZone, useRelay, type RelayOutline } from '../store/relay'
import { listZones, MAX_ZONE_LENGTH, normalizeZone, zonesOf } from '../lib/zones'
import { openRelayUsing, planZoneRename, zoneUsage } from '../lib/roster'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Section } from './ui'
import { ZoneChip } from './ZoneChip'
import { announceZoneRenamed } from './zoneRenamed'

/** 沒有工號時，同一個人靠什麼判斷——直接寫給操作的人看 */
function identityNote(hasId: boolean, hasDept: boolean): string {
  if (hasId) return ''
  return hasDept
    ? '沒有工號時，姓名與部門都相同就視為同一人。'
    : '沒有工號也沒有部門時，同名就視為同一人；真的有兩位同名，請在姓名後加註區分（例如「王小明A」）。'
}

/** 名單設定：這次名單有哪些欄位、分成哪些分區。要在加入人員之前先決定。 */
export function RosterSetupCard() {
  const people = useStore((s) => s.people)
  const prizes = useStore((s) => s.prizes)
  const flow = useStore((s) => s.flow)
  const roster = useStore((s) => s.roster)
  const updateRoster = useStore((s) => s.updateRoster)
  const addZone = useStore((s) => s.addZone)
  const removeZone = useStore((s) => s.removeZone)
  const renameZone = useStore((s) => s.renameZone)

  const [name, setName] = useState('')
  /** 等待確認刪除的分區 */
  const [asking, setAsking] = useState<string | null>(null)
  /** 正在改名的分區 */
  const [editing, setEditing] = useState<string | null>(null)
  /** 改名正在向伺服器確認 */
  const [busy, setBusy] = useState(false)
  /** 剛結束改名的分區：鍵盤焦點放回它的改名按鈕 */
  const [refocus, setRefocus] = useState<string | null>(null)

  const zones = useMemo(() => listZones(people, prizes, roster.zones).filter(Boolean), [people, prizes, roster.zones])
  const headcount = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of people) for (const z of zonesOf(p)) map.set(z, (map.get(z) ?? 0) + 1)
    return map
  }, [people])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const res = addZone(name)
    if (!res.ok) {
      toastError(res.reason ?? '新增分區失敗')
      return
    }
    toast(`已新增分區「${normalizeZone(name)}」`)
    setName('')
  }

  /** 還沒抽完的接力抽獎（含暫停中）是照分區名稱找人的，這時改名或刪除會讓它沒有人可抽 */
  const warnIfBusy = (zone: string, doing: string, sessions: readonly RelayOutline[] = useRelay.getState().view.sessions) => {
    const title = openRelayUsing(zone, sessions)
    if (title) toastError(`接力抽獎「${title}」還沒抽完，正在使用「${zone}」，抽完後才能${doing}`)
    return title !== null
  }

  const stopEditing = (zone: string) => {
    setEditing(null)
    setRefocus(zone)
  }

  const rename = async (from: string, name: string) => {
    const plan = planZoneRename(useStore.getState(), from, name)
    if (!plan.ok) {
      toastError(plan.reason)
      return
    }
    if (plan.zone === from) {
      stopEditing(from)
      return
    }
    setBusy(true)
    try {
      // 由伺服器判斷有沒有場次正在使用，並把已抽完場次裡的名稱一起換掉
      const blocked = await renameRelayZone(from, plan.zone)
      if (blocked) {
        toastError(blocked)
        return
      }
      const res = renameZone(from, plan.zone)
      if (!res.ok) {
        toastError(res.reason)
        return
      }
      announceZoneRenamed(from, plan.zone)
      toast(`已把分區「${from}」改名為「${plan.zone}」`)
      stopEditing(plan.zone)
    } finally {
      setBusy(false)
    }
  }

  /** 刪除前向伺服器要最新的場次再確認一次：畫面上的清單可能慢一步 */
  const remove = async (zone: string) => {
    const sessions = await freshRelaySessions()
    if (!sessions) {
      toastError(`連不到抽獎服務，無法確認接力抽獎有沒有用到「${zone}」，請稍後再試`)
      return
    }
    if (warnIfBusy(zone, '刪除', sessions)) return
    const res = removeZone(zone)
    if (!res.ok) toastError(res.reason)
    else toast(res.people ? `已刪除分區「${zone}」，${res.people} 人移出這個分區` : `已刪除分區「${zone}」`)
  }

  /** 有人在裡面才需要再確認；會被擋下的情況直接顯示原因 */
  const askRemove = (zone: string) => {
    if (warnIfBusy(zone, '刪除')) return
    const usage = zoneUsage(zone, { people, prizes, flow })
    if (usage.people > 0 && !usage.prizes.length && !usage.relays.length) setAsking(zone)
    else void remove(zone)
  }

  return (
    <>
      <Section title="名單設定" sub="先決定這次名單有哪些欄位、分成哪些分區，再加入人員">
        <div className="row" style={{ marginBottom: 8 }}>
          <span style={{ fontSize: 13.5 }}>這次名單包含</span>
          <label className="prize-effect-toggle" title="姓名一定要有">
            <input type="checkbox" checked disabled readOnly />
            姓名
          </label>
          <label className="prize-effect-toggle">
            <input type="checkbox" checked={roster.hasDept} onChange={(e) => updateRoster({ hasDept: e.target.checked })} />
            部門
          </label>
          <label className="prize-effect-toggle">
            <input type="checkbox" checked={roster.hasId} onChange={(e) => updateRoster({ hasId: e.target.checked })} />
            工號
          </label>
        </div>
        <p className="gift-note" style={{ marginBottom: 18 }}>
          沒勾選的欄位，匯入時不讀取，大螢幕、名單、中獎記錄與匯出也不顯示；先前已匯入的內容仍保留，重新勾選就會再出現。
          {identityNote(roster.hasId, roster.hasDept)}
          請在加入人員之前決定：之後才勾選工號，先前沒有工號的人會顯示系統自動產生的代號，再匯入帶工號的檔案也認不出是同一人。
          {!roster.hasDept && '沒有部門時，「抽獎規則」的部門保底不會生效。'}
        </p>

        <div className="field">
          <span>分區</span>
          {zones.length > 0 ? (
            <div className="zone-chips" style={{ marginBottom: 10 }}>
              {zones.map((zone) => (
                <ZoneChip
                  key={zone}
                  zone={zone}
                  count={headcount.get(zone) ?? 0}
                  editing={editing === zone}
                  busy={busy}
                  refocus={refocus === zone}
                  onEdit={() => {
                    if (!warnIfBusy(zone, '改名')) setEditing(zone)
                  }}
                  onCancel={() => stopEditing(zone)}
                  onRename={(name) => void rename(zone, name)}
                  onRemove={() => askRemove(zone)}
                />
              ))}
            </div>
          ) : (
            <p className="gift-note" style={{ marginBottom: 10 }}>
              還沒有分區。所有人一起抽就不用設定；要讓不同的人抽不同的獎（例如「資深」「新人」），先在這裡新增分區。
            </p>
          )}
          <form className="row" onSubmit={submit}>
            <input
              type="text"
              value={name}
              maxLength={MAX_ZONE_LENGTH}
              onChange={(e) => setName(e.target.value)}
              placeholder="分區名稱，例如 資深"
              aria-label="新分區名稱"
              style={{ maxWidth: 220 }}
            />
            <button type="submit" className="btn btn-outline btn-sm" disabled={!name.trim()}>
              ＋ 新增分區
            </button>
          </form>
          <span className="hint">
            按 ✎ 可以改名，名單、獎項與接力環節裡的名稱會一起更新。同一個人可以屬於多個分區，在下方「名單總覽」逐人勾選，或匯入時指定。哪個分區能抽哪些獎項，到「分區設定」。
          </span>
        </div>
      </Section>

      <ConfirmDialog
        open={asking !== null}
        danger
        title={`刪除分區「${asking ?? ''}」？`}
        message={`目前有 ${asking ? headcount.get(asking) ?? 0 : 0} 人屬於這個分區，刪除後他們會移出這個分區，人員本身與其他分區保留。`}
        confirmText="確認刪除"
        onConfirm={() => {
          if (asking) void remove(asking)
          setAsking(null)
        }}
        onCancel={() => setAsking(null)}
      />
    </>
  )
}
