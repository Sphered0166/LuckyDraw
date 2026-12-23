import { useEffect, useRef } from 'react'
import type { DrawItem } from '../hooks/useLottery'

const MEDALS = ['✧', '♔', '✦', '◇']

/**
 * 大螢幕左欄的獎項清單，順序與流程編排相同。
 * 只列出設定為「顯示」的環節，以及正在抽的這一個；其餘不預先透露。
 */
export function StageSchedule({ items, disabled = false }: { items: DrawItem[]; disabled?: boolean }) {
  const visible = items.filter((item) => item.show || item.active)
  const current = useRef<HTMLButtonElement>(null)
  const activeKey = visible.find((item) => item.active)?.key
  useEffect(() => {
    const el = current.current
    const list = el?.parentElement
    if (!el || !list) return
    const reveal = () => {
      list.scrollTop = el.offsetTop - list.offsetTop - (list.clientHeight - el.clientHeight) / 2
      list.scrollLeft = el.offsetLeft - list.offsetLeft - (list.clientWidth - el.clientWidth) / 2
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(list)
    return () => observer.disconnect()
  }, [activeKey])

  return (
    <>
      <div className="panel-label">今晚的幸運 <span>PRIZES</span></div>
      <div className="prize-list">
        {visible.map((item, i) => (
          <button
            key={item.key}
            ref={item.active ? current : undefined}
            type="button"
            className={`prize-option${item.active ? ' selected' : ''}`}
            aria-pressed={item.active}
            disabled={disabled}
            onClick={() => void item.select()}
          >
            <span className="medal">{MEDALS[i % MEDALS.length]}</span>
            <span className="prize-meta">
              <strong>{item.title}</strong>
              <small>{item.note}</small>
            </span>
            <span className="quota">{item.done ? '✓' : `${item.used}/${item.limit}`}</span>
          </button>
        ))}
        {!visible.length && <p className="prize-list-empty">獎項即將揭曉</p>}
      </div>
    </>
  )
}
