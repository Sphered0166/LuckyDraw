import { useEffect, useRef } from 'react'

type Listener = (from: string, to: string) => void

const listeners = new Set<Listener>()

/** 名單設定改了分區名稱：通知同一頁其他記著舊名稱的地方（篩選、已點選的分區）跟著換 */
export function announceZoneRenamed(from: string, to: string): void {
  listeners.forEach((listener) => listener(from, to))
}

/** 畫面上記著分區名稱的元件用這個跟上改名，否則選好的分區會悄悄變回「沒選」 */
export function useZoneRenamed(listener: Listener): void {
  const latest = useRef(listener)
  latest.current = listener
  useEffect(() => {
    const call: Listener = (from, to) => latest.current(from, to)
    listeners.add(call)
    return () => {
      listeners.delete(call)
    }
  }, [])
}
