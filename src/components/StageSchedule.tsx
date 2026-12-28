import { Fragment, useEffect, useRef } from 'react'
import type { DrawItem } from '../hooks/useLottery'
import type { GiftProgress } from '../lib/gifts'

const MEDALS = ['✧', '♔', '✦', '◇']

/**
 * 大螢幕左欄的獎項清單，順序與流程編排相同。
 * 開場待機時列出全部；開始之後只列設定為「顯示」的環節，以及正在抽的這一個。
 */
export function StageSchedule({ items, disabled = false, all = false, roundGifts }: {
  items: DrawItem[]
  disabled?: boolean
  /** 抽獎還沒開始：列出整份排程 */
  all?: boolean
  /** 目前獎項分幾輪抽時，這一輪會抽到的獎品，列在它的下方 */
  roundGifts?: readonly GiftProgress[]
}) {
  const visible = all ? items : items.filter((item) => item.show || item.active)
  const current = useRef<HTMLButtonElement>(null)
  const activeKey = visible.find((item) => item.active)?.key
  const giftRows = roundGifts?.length ?? 0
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
  }, [activeKey, giftRows])

  return (
    <>
      <div className="panel-label">今晚的幸運 <span>PRIZES</span></div>
      <div className="prize-list">
        {visible.map((item, i) => (
          <Fragment key={item.key}>
          <button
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
          {item.active && giftRows > 0 && (
            <ul className="round-gifts" aria-label="本輪獎品">
              {roundGifts!.map((gift) => (
                <li key={gift.id}><span>{gift.name}</span><b>{gift.used}/{gift.qty}</b></li>
              ))}
            </ul>
          )}
          </Fragment>
        ))}
        {!visible.length && <p className="prize-list-empty">獎項即將揭曉</p>}
      </div>
    </>
  )
}
