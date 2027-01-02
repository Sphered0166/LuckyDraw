import { useEffect, useState } from 'react'
import { relayEndText, useRelay, type RelaySession } from '../store/relay'
import { unlockAudio } from '../lib/audio'

/** 按鈕上的字：告訴現場「按下去會發生什麼」 */
function labelOf(s: RelaySession): string {
  switch (s.step) {
    case 'person':
      return s.order === 'shuffle' ? '✦ 抽出場順序' : s.done ? '✦ 抽出下一位' : '✦ 抽出第一位'
    case 'order':
      return s.upcoming[0] ? `請 ${s.upcoming[0].name} 上台` : '繼續'
    case 'gift':
      return '✦ 開始抽獎'
    case 'result':
      if (!s.peopleLeft || !s.giftsLeft) return '完成'
      return s.order === 'relay' ? '✦ 抽出下一位' : `下一位：${s.upcoming[0]?.name ?? ''}`
    case 'finished':
      return relayEndText(s)
    default:
      return '停止 · 揭曉'
  }
}

/** 接力抽獎共用的按鈕狀態；開始滾動後 0.9 秒內不能停止，避免連按兩下直接開獎 */
export function useRelayButton() {
  const session = useRelay((s) => s.view.session)
  const busy = useRelay((s) => s.busy)
  const send = useRelay((s) => s.send)
  const rolling = !!session?.step.startsWith('rolling')
  const [stopReady, setStopReady] = useState(false)
  useEffect(() => {
    setStopReady(false)
    if (!rolling) return
    const timer = setTimeout(() => setStopReady(true), 900)
    return () => clearTimeout(timer)
  }, [rolling, session?.step])

  const waiting = rolling && !stopReady
  const disabled = !session || session.step === 'finished' || waiting || busy
  return {
    rolling,
    disabled,
    label: !session ? '' : waiting ? '幸運匯聚中…' : labelOf(session),
    press: () => {
      unlockAudio()
      if (!disabled) void send('press')
    },
  }
}

export function RelayButton({ className, rollingClass }: { className: string; rollingClass: string }) {
  const { label, disabled, rolling, press } = useRelayButton()
  return (
    <button type="button" className={`${className}${rolling ? ` ${rollingClass}` : ''}`} disabled={disabled} onClick={press}>
      {label}
    </button>
  )
}
