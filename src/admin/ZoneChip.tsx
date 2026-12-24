import { useEffect, useRef, useState, type FormEvent } from 'react'
import { MAX_ZONE_LENGTH } from '../lib/zones'

type Props = {
  zone: string
  /** 屬於這個分區的人數 */
  count: number
  editing: boolean
  /** 改名正在向伺服器確認，暫時不能再送出 */
  busy: boolean
  /** 剛結束改名（儲存或取消）：把鍵盤焦點放回改名按鈕 */
  refocus: boolean
  onEdit: () => void
  onCancel: () => void
  onRename: (name: string) => void
  onRemove: () => void
}

/** 名單設定裡的一個分區：顯示名稱與人數，可以改名或刪除 */
export function ZoneChip({ zone, count, editing, busy, refocus, onEdit, onCancel, onRename, onRemove }: Props) {
  const editButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (refocus && !editing) editButton.current?.focus()
  }, [refocus, editing])

  if (editing) return <RenameForm zone={zone} busy={busy} onCancel={onCancel} onRename={onRename} />
  return (
    <span className="chip is-static">
      {zone}
      <small>{count} 人</small>
      <button ref={editButton} type="button" className="edit" aria-label={`重新命名分區 ${zone}`} title={`重新命名「${zone}」`} onClick={onEdit}>
        ✎
      </button>
      <button type="button" aria-label={`刪除分區 ${zone}`} title={`刪除分區「${zone}」`} onClick={onRemove}>
        ×
      </button>
    </span>
  )
}

function RenameForm({ zone, busy, onCancel, onRename }: Pick<Props, 'zone' | 'busy' | 'onCancel' | 'onRename'>) {
  const [name, setName] = useState(zone)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!busy) onRename(name)
  }

  return (
    <form
      className="chip is-static is-editing"
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel()
      }}
    >
      <input
        type="text"
        autoFocus
        value={name}
        maxLength={MAX_ZONE_LENGTH}
        aria-label={`分區「${zone}」的新名稱`}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setName(e.target.value)}
      />
      <button type="submit" disabled={busy || !name.trim()}>
        儲存
      </button>
      <button type="button" onClick={onCancel}>
        取消
      </button>
    </form>
  )
}
