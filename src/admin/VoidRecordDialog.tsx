import { useEffect, useId, useState } from 'react'
import type { WinRecord } from '../store/types'

export type VoidChoice = {
  /** 同一輪的得主全部作廢 */
  wholeRound: boolean
  /** 作廢的人一併移出名單 */
  removePeople: boolean
  /** 作廢後把大螢幕切到這個獎項，準備重抽 */
  redraw: boolean
}

type Props = {
  record: WinRecord
  /** 同一輪的中獎記錄有幾筆（含這一筆） */
  roundSize: number
  /** 這個人另外還有幾筆中獎記錄；有的話名單上要留著 */
  otherWins: number
  busy: boolean
  onConfirm: (choice: VoidChoice) => void
  onCancel: () => void
}

/** 作廢中獎記錄前的確認：只作廢這一位或整輪、作廢的人之後還能不能被抽到、要不要馬上重抽 */
export function VoidRecordDialog({ record, roundSize, otherWins, busy, onConfirm, onCancel }: Props) {
  const [wholeRound, setWholeRound] = useState(false)
  const [removePeople, setRemovePeople] = useState(false)
  const titleId = useId()
  const group = useId()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onCancel])

  const count = wholeRound ? roundSize : 1
  // 他還是別的獎項的得主，名單上要留著
  const mustStay = !wholeRound && otherWins > 0
  const confirm = (redraw: boolean) => onConfirm({ wholeRound, removePeople: removePeople && !mustStay, redraw })

  return (
    <div className="dialog-backdrop" onClick={busy ? undefined : onCancel}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}>
        <h3 id={titleId}>
          作廢「{record.person.name}」的{record.prizeName}？
        </h3>
        <p>
          作廢後，「{record.gift}」的名額會退回，可以重抽。作廢的記錄會留在本頁下方的「已作廢的記錄」，無法復原。
        </p>

        {roundSize > 1 && (
          <fieldset className="dialog-options">
            <legend>作廢範圍</legend>
            <label>
              <input type="radio" name={`${group}-scope`} checked={!wholeRound} disabled={busy} onChange={() => setWholeRound(false)} />
              <span>只作廢 {record.person.name}</span>
            </label>
            <label>
              <input type="radio" name={`${group}-scope`} checked={wholeRound} disabled={busy} onChange={() => setWholeRound(true)} />
              <span>
                同一輪抽出的 {roundSize} 位全部作廢
                <small>例如誤按開始、抽錯獎項</small>
              </span>
            </label>
          </fieldset>
        )}

        <fieldset className="dialog-options">
          <legend>{wholeRound ? '這些人之後' : `${record.person.name} 之後`}</legend>
          <label>
            <input type="radio" name={`${group}-person`} checked={!removePeople || mustStay} disabled={busy} onChange={() => setRemovePeople(false)} />
            <span>
              放回抽獎池
              <small>還能再被抽到，包含接下來的重抽</small>
            </span>
          </label>
          <label className={mustStay ? 'is-disabled' : undefined}>
            <input
              type="radio"
              name={`${group}-person`}
              checked={removePeople && !mustStay}
              disabled={busy || mustStay}
              onChange={() => setRemovePeople(true)}
            />
            <span>
              移出名單
              <small>
                {mustStay
                  ? `他還有 ${otherWins} 筆其他的中獎記錄，要留在名單上`
                  : wholeRound
                    ? '不在場或放棄：之後都不會再抽到；還有其他中獎記錄的人會留著'
                    : '不在場或放棄：之後都不會再抽到他'}
              </small>
            </span>
          </label>
        </fieldset>

        {record.relayId && (
          <p style={{ marginTop: 14, fontSize: 13 }}>
            這是接力抽獎「{record.relayTitle || '接力抽獎'}」的記錄。那一場如果已經抽完，「只作廢」不會重新開始；要讓下一位補抽這份獎品，請選「作廢並重抽」，或之後到「接力抽獎」頁按「接著抽」。
          </p>
        )}

        <div className="dialog-actions">
          <button type="button" className="btn btn-outline" onClick={onCancel} disabled={busy} autoFocus>
            取消
          </button>
          <button type="button" className="btn btn-outline" onClick={() => confirm(false)} disabled={busy}>
            只作廢{count > 1 ? ` ${count} 筆` : ''}
          </button>
          <button type="button" className="btn btn-danger" onClick={() => confirm(true)} disabled={busy}>
            {busy ? '處理中…' : `作廢並重抽${count > 1 ? ` ${count} 位` : ''}`}
          </button>
        </div>
      </div>
    </div>
  )
}
