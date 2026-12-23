import { useState } from 'react'
import { giftTotal, isMultiGift, parseGiftLines } from '../lib/gifts'
import { uid } from '../lib/random'
import type { GiftItem, Prize } from '../store/types'
import { NumberInput, Switch } from './ui'

/** 剛開啟時依「獎品數量」先展開空白列，太多就不展開，改用批次貼上 */
const MAX_BLANK_ROWS = 100

type Props = {
  prize: Prize
  /** 該獎項已抽出的總人數；大於 0 時不能切換模式 */
  used: number
  /** 各項獎品已抽出的份數 */
  usedByGift: Record<string, number>
  batchMax: number
  onChange: (patch: Pick<Prize, 'giftItems' | 'total' | 'maxDraw'>) => void
  onRaiseBatchMax: (n: number) => void
}

export function GiftItemsEditor({ prize, used, usedByGift, batchMax, onChange, onRaiseBatchMax }: Props) {
  const [bulk, setBulk] = useState('')
  const enabled = isMultiGift(prize)
  const items = prize.giftItems ?? []
  const total = giftTotal(items)

  const setItems = (next: GiftItem[]) => {
    const sum = giftTotal(next)
    onChange({ giftItems: next, total: sum, maxDraw: sum })
  }
  const blank = (): GiftItem => ({ id: uid(), name: '', qty: 1 })
  const patchItem = (id: string, patch: Partial<GiftItem>) =>
    setItems(items.map((item) => (item.id === id ? { ...item, ...patch } : item)))

  const toggle = (on: boolean) => {
    if (on) setItems(Array.from({ length: Math.min(MAX_BLANK_ROWS, Math.max(1, prize.total)) }, blank))
    else onChange({ giftItems: undefined, total: prize.total, maxDraw: prize.total })
  }

  const addBulk = () => {
    const parsed = parseGiftLines(bulk)
    if (!parsed.length) return
    setItems([...items.filter((item) => item.name.trim()), ...parsed])
    setBulk('')
  }

  if (!enabled) {
    return (
      <div className="prize-effect-panel">
        {used === 0 && <Switch checked={false} onChange={toggle} label="這個獎項包含多種獎品" />}
        <p className="gift-note">
          {used > 0
            ? '這個獎項已有中獎記錄，不能改成多種獎品。請清空中獎記錄，或另外新增一個獎項。'
            : '開啟後可逐項設定獎品，每位得主各得一份。預設一輪同時抽完，適合價值較低的獎品；想讓得主一位一位上台抽，到「流程編排」把抽法改成接力。'}
        </p>
      </div>
    )
  }

  return (
    <div className="prize-effect-panel">
      <div className="prize-effect-row">
        {used > 0 ? (
          <strong className="gift-title">多種獎品</strong>
        ) : (
          <Switch checked onChange={toggle} label="這個獎項包含多種獎品" />
        )}
        <span className="gift-note">
          共 {items.length} 項、{total} 份 → 一輪抽出 <b>{total}</b> 人
        </span>
      </div>

      <div className="gift-list">
        {items.map((item, i) => {
          const drawn = usedByGift[item.id] ?? 0
          return (
            <div className="gift-row" key={item.id}>
              <span className="gift-no">{i + 1}</span>
              <input
                type="text"
                maxLength={40}
                value={item.name}
                placeholder="獎品名稱"
                aria-label={`第 ${i + 1} 項獎品名稱`}
                onChange={(e) => patchItem(item.id, { name: e.target.value })}
              />
              <NumberInput
                value={item.qty}
                min={Math.max(1, drawn)}
                max={1000}
                onChange={(qty) => patchItem(item.id, { qty })}
                ariaLabel={`第 ${i + 1} 項獎品數量`}
              />
              <span className="gift-note">{drawn > 0 ? `已抽 ${drawn}` : '份'}</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={drawn > 0 || items.length <= 1}
                title={drawn > 0 ? '這項獎品已經抽出，無法移除' : ''}
                aria-label={`移除第 ${i + 1} 項獎品`}
                onClick={() => setItems(items.filter((x) => x.id !== item.id))}
              >
                移除
              </button>
            </div>
          )
        })}
      </div>

      <div>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setItems([...items, blank()])}>
          ＋ 新增一項
        </button>
      </div>

      <label className="field gift-bulk">
        <span>批次貼上（一行一項，可從 Excel 直接複製；行尾寫「x3」代表 3 份）</span>
        <textarea
          rows={4}
          value={bulk}
          placeholder={'保溫杯\n咖啡禮券 x3\n無線滑鼠'}
          onChange={(e) => setBulk(e.target.value)}
        />
      </label>
      <div>
        <button type="button" className="btn btn-outline btn-sm" disabled={!bulk.trim()} onClick={addBulk}>
          加入清單（會取代還沒填名稱的空白列）
        </button>
      </div>

      {total > batchMax && (
        <p className="gift-warn">
          目前「每輪人數上限」是 {batchMax} 人，這 {total} 份無法一輪抽完。{' '}
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onRaiseBatchMax(total)}>
            把上限調到 {total} 人
          </button>
        </p>
      )}
      <p className="gift-note">
        大螢幕與名單會依這份清單的順序排列，得主則是隨機配對。若現場把「本輪抽取」調少，會由上而下先抽前面幾項。改完請按右上角「儲存獎項」。
      </p>
    </div>
  )
}
