import { useEffect } from 'react'
import { create } from 'zustand'

type Props = {
  open: boolean
  title: string
  message: string
  confirmText?: string
  cancelText?: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmText = '確認',
  cancelText = '取消',
  danger,
  onConfirm,
  onCancel,
}: Props) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onCancel])

  if (!open) return null

  return (
    <div className="dialog-backdrop" onClick={onCancel}>
      <div className="dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        <p>{message}</p>
        <div className="dialog-actions">
          <button type="button" className="btn btn-outline" onClick={onCancel}>
            {cancelText}
          </button>
          <button
            type="button"
            className={danger ? 'btn btn-danger' : 'btn btn-primary'}
            onClick={onConfirm}
            autoFocus
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  )
}

type Ask = Pick<Props, 'title' | 'message' | 'confirmText' | 'cancelText' | 'danger'>
const useAsk = create<{ ask: (Ask & { resolve: (ok: boolean) => void }) | null }>(() => ({ ask: null }))

/** 跳出確認視窗並等待回答；給不方便自己擺放對話框的流程控制使用 */
export function askConfirm(ask: Ask): Promise<boolean> {
  useAsk.getState().ask?.resolve(false)
  return new Promise((resolve) => useAsk.setState({ ask: { ...ask, resolve } }))
}

export function ConfirmLayer() {
  const ask = useAsk((s) => s.ask)
  const answer = (ok: boolean) => {
    ask?.resolve(ok)
    useAsk.setState({ ask: null })
  }
  return (
    <ConfirmDialog {...(ask ?? { title: '', message: '' })} open={!!ask} onConfirm={() => answer(true)} onCancel={() => answer(false)} />
  )
}
