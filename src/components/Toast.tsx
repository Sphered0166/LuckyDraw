import { create } from 'zustand'

type ToastItem = { id: number; text: string; kind: 'info' | 'error' }

type ToastStore = {
  items: ToastItem[]
  push: (text: string, kind?: 'info' | 'error') => void
  dismiss: (id: number) => void
}

let seq = 0

export const useToast = create<ToastStore>((set) => ({
  items: [],
  push: (text, kind = 'info') => {
    const id = ++seq
    set((s) => ({ items: [...s.items, { id, text, kind }].slice(-3) }))
    setTimeout(() => {
      set((s) => ({ items: s.items.filter((i) => i.id !== id) }))
    }, 3200)
  },
  dismiss: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
}))

export const toast = (text: string) => useToast.getState().push(text, 'info')
export const toastError = (text: string) => useToast.getState().push(text, 'error')

export function ToastLayer() {
  const items = useToast((s) => s.items)
  const dismiss = useToast((s) => s.dismiss)
  if (!items.length) return null
  return (
    <div className="toast-layer" role="status" aria-live="polite">
      {items.map((t) => (
        <div
          key={t.id}
          className={t.kind === 'error' ? 'toast error' : 'toast'}
          onClick={() => dismiss(t.id)}
        >
          {t.text}
        </div>
      ))}
    </div>
  )
}
