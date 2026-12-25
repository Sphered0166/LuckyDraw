import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useStore } from '../store/useStore'
import { MAX_DEPT_LENGTH, MAX_ID_LENGTH, MAX_NAME_LENGTH } from '../lib/roster'
import { submitPersonEdit } from '../lib/peopleActions'
import { reloadFromSource, useStorage } from '../lib/persist'
import { freshRelaySessions } from '../store/relay'
import { toast } from '../components/Toast'
import type { Person } from '../store/types'

type Props = {
  person: Person
  /** 已有中獎記錄：記錄是照工號認人的，工號不能改 */
  hasWon: boolean
  onClose: () => void
}

/** 修改名單裡一個人的姓名、部門、工號（打錯字時不必移除再重加）。分區直接在名單上點 */
export function PersonEditDialog({ person, hasWon, onClose }: Props) {
  const roster = useStore((s) => s.roster)
  const updatePerson = useStore((s) => s.updatePerson)
  /** 打開視窗時的資料：用來分辨哪些欄位是自己改的 */
  const [opened] = useState(person)
  const [name, setName] = useState(person.name)
  const [dept, setDept] = useState(person.dept)
  const [id, setId] = useState(person.id)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const titleId = useId()

  // 儲存送出後（改工號要先問伺服器，可能要等一下）不能再取消：視窗關了，修改卻照樣存進去
  const saving = useRef(false)
  const close = () => {
    if (!saving.current) onClose()
  }
  const closeRef = useRef(close)
  closeRef.current = close

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving.current) return
    saving.current = true
    setBusy(true)
    try {
      // 改工號前要向伺服器確認什麼，規則在 lib/peopleActions（有自動化測試）
      const res = await submitPersonEdit(opened, { name, dept, id }, {
        hasId: roster.hasId,
        online: useStorage.getState().mode === 'json',
        reload: reloadFromSource,
        relaySessions: freshRelaySessions,
        personNow: (personId) => useStore.getState().people.find((p) => p.id === personId),
        update: updatePerson,
      })
      if (!res.ok) {
        setError(res.reason)
        return
      }
      toast(`已更新「${res.person.name}」的資料`)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '儲存失敗，請再試一次')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return (
    <div className="dialog-backdrop" onClick={close}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()} onSubmit={(e) => void submit(e)}>
        <h3 id={titleId}>修改「{person.name}」的資料</h3>
        <p>
          分區請直接點名單上那一列的分區。
          {hasWon
            ? '他已有中獎記錄，工號不能改；姓名與部門改了之後，中獎記錄與匯出的名單會顯示新的內容。'
            : roster.hasId && '有接力抽獎的場次時（抽完的也算）不能改工號：場次是照工號排隊的，要先到「接力抽獎」頁清除進度。'}
        </p>
        <label className="field">
          <span>姓名</span>
          <input type="text" value={name} maxLength={MAX_NAME_LENGTH} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        {roster.hasDept && (
          <label className="field">
            <span>部門（可留空）</span>
            <input type="text" value={dept} maxLength={MAX_DEPT_LENGTH} onChange={(e) => setDept(e.target.value)} />
          </label>
        )}
        {roster.hasId && (
          <label className="field">
            <span>工號{hasWon && '（已有中獎記錄，不能改）'}</span>
            <input type="text" value={id} maxLength={MAX_ID_LENGTH} disabled={hasWon} onChange={(e) => setId(e.target.value)} />
          </label>
        )}
        {error && <p className="gift-warn" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn btn-outline" onClick={close} disabled={busy}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={!name.trim() || busy}>
            儲存
          </button>
        </div>
      </form>
    </div>
  )
}
