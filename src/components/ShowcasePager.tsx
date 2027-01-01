import type { MouseEvent } from 'react'

type Props = {
  /** 從 0 起算 */
  page: number
  total: number
  /** 這一頁是哪些部門（或分區、工號範圍） */
  label: string
  onTurn: (delta: -1 | 1) => void
}

/**
 * 全螢幕中獎名單的翻頁列：一輪抽出的人一頁放不下時才出現。
 * 中間的大字是「這一頁是誰」（例如部門名稱），主持人可以照著請該部門看螢幕。
 */
export function ShowcasePager({ page, total, label, onTurn }: Props) {
  const last = page >= total - 1
  // 用滑鼠點翻頁鈕後不要讓焦點留在按鈕上，否則接著按空白鍵會變成再按一次這顆按鈕
  const keepFocus = (e: MouseEvent) => e.preventDefault()
  return (
    <nav className="winner-showcase-pager" aria-label="得主名單分頁">
      <button type="button" className="pager-btn" aria-label="上一頁" disabled={page <= 0} onMouseDown={keepFocus} onClick={() => onTurn(-1)}>
        ‹
      </button>
      <div className="pager-label" aria-live="polite">
        {label && <strong>{label}</strong>}
        <small>
          第 {page + 1} / {total} 頁 · {last ? '最後一頁' : '按空白鍵看下一頁'}
        </small>
      </div>
      <button type="button" className="pager-btn" aria-label="下一頁" disabled={last} onMouseDown={keepFocus} onClick={() => onTurn(1)}>
        ›
      </button>
    </nav>
  )
}
