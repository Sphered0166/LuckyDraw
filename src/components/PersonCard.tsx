import { memo } from 'react'
import type { Winner } from '../store/types'
import { useStore } from '../store/useStore'

/** 按姓名長度選字號檔位，保證 2~6 字都能完整落在圓內 */
function lenKey(name: string): string {
  const len = [...name].length
  if (len <= 2) return '2'
  if (len <= 6) return String(len)
  return 'long'
}

type Props = {
  person: Winner
  /** 揭曉時按順序錯開出場 */
  delay?: number
  animate?: boolean
}

/**
 * 大螢幕上的單人卡片
 * 結構：大圓（完整姓名） / 部門 / 工號 / 獎品（僅「多種獎品」的獎項）
 * 名單沒有部門或工號欄時不顯示該項；部門那一行仍保留高度，版面計算不用跟著變。
 */
export const PersonCard = memo(function PersonCard({ person, delay = 0, animate = true }: Props) {
  const showDept = useStore((s) => s.roster.hasDept)
  const showId = useStore((s) => s.roster.hasId)
  return (
    <div className="person" style={animate ? { animationDelay: `${delay}ms` } : undefined}>
      <div className="avatar" data-len={lenKey(person.name)} title={person.name}>
        {person.name}
      </div>
      <strong className="person-dept" title={showDept ? person.dept : undefined}>
        {showDept ? person.dept || '—' : '\u00A0'}
      </strong>
      {showId && <small className="person-id">{person.id}</small>}
      {person.gift && (
        <span className="person-gift" title={person.gift}>
          {person.gift}
        </span>
      )}
    </div>
  )
})

type SeatProps = {
  /** 入場錯開，做出依次浮現的效果 */
  delay?: number
}

/**
 * 席位上的佔位人形（頭 + 肩的剪影），表示「這個位子上會站一個人」。
 *
 * 用內聯 SVG 而不是 emoji（👤）：emoji 的字形與配色隨系統字型變化，
 * 投到大螢幕上不可控；SVG 走 currentColor、顏色繼承 `.avatar`，
 * 有背景圖時那套提亮規則也能自動生效。
 */
function SeatFigure() {
  return (
    <svg className="seat-figure" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="7.8" r="4.1" fill="currentColor" />
      <path
        d="M12 13.5c-4.5 0-8.2 2.7-8.2 6.1 0 .6.5 1.1 1.1 1.1h14.2c.6 0 1.1-.5 1.1-1.1 0-3.4-3.7-6.1-8.2-6.1Z"
        fill="currentColor"
      />
    </svg>
  )
}

/**
 * 空席位：還沒揭曉的位置顯示「虛位以待」。
 *
 * 待機時不再預告待抽人員的姓名——那樣觀眾會把候選名單誤當成中獎名單，
 * 也等於提前洩露了結果。改成空席位後，一眼能看出「本輪會揭曉幾個人」。
 */
export const EmptySeat = memo(function EmptySeat({ delay = 0 }: SeatProps) {
  return (
    <div className="person seat" style={{ animationDelay: `${delay}ms` }} aria-hidden="true">
      <div className="avatar">
        <SeatFigure />
      </div>
      <strong className="person-dept">虛位以待</strong>
      <small className="person-id">LUCKY SEAT</small>
    </div>
  )
})
