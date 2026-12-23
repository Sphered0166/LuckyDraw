import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkGiftItems, nextGifts, normalizeGiftItems, parseGiftLines, winnerOf } from '../src/lib/gifts.ts'
import { computeStageWallLayout } from '../src/lib/stageLayout.ts'

const prize = {
  id: 'r1', name: '第一輪', gift: '多款好禮', total: 4, maxDraw: 4,
  giftItems: [
    { id: 'a', name: '保溫杯', qty: 1 },
    { id: 'b', name: '咖啡禮券', qty: 2 },
    { id: 'c', name: '滑鼠', qty: 1 },
  ],
}
const plain = { id: 'p4', name: '三等獎', gift: '禮盒', total: 3, maxDraw: 3 }
const rec = (giftId, gift, prizeId = 'r1') => ({ prizeId, giftId, gift, person: { id: 'x', name: '王小明', dept: '業務' } })

test('多種獎品：每份獎品剛好發一次，並照清單順序', () => {
  assert.deepEqual(nextGifts(prize, [], 4).map((g) => g.gift), ['保溫杯', '咖啡禮券', '咖啡禮券', '滑鼠'])
})

test('分批抽時接著發剩下的獎品，不重複也不遺漏', () => {
  const first = nextGifts(prize, [], 2)
  const records = first.map((g) => rec(g.giftId, g.gift))
  assert.deepEqual(nextGifts(prize, records, 2).map((g) => g.gift), ['咖啡禮券', '滑鼠'])
  // 其他獎項的記錄不影響
  assert.equal(nextGifts(prize, [rec('a', '保溫杯', 'other')], 1)[0].gift, '保溫杯')
})

test('一般獎項維持原行為，記錄不帶 giftId', () => {
  assert.deepEqual(nextGifts(plain, [], 2), [{ gift: '禮盒' }, { gift: '禮盒' }])
  assert.equal(winnerOf(rec(undefined, '禮盒')).gift, undefined)
  assert.equal(winnerOf(rec('a', '保溫杯')).gift, '保溫杯')
})

test('儲存檢查：空白名稱、少於已抽、移除已抽、抽過後切換模式都會被擋', () => {
  const drawn = [rec('b', '咖啡禮券'), rec('b', '咖啡禮券')]
  const withItems = (giftItems) => ({ ...prize, giftItems })
  assert.equal(checkGiftItems(prize, prize, drawn), '')
  assert.match(checkGiftItems(withItems([{ id: 'a', name: ' ', qty: 1 }]), prize, []), /還沒填名稱/)
  assert.match(checkGiftItems(withItems([{ id: 'b', name: '咖啡禮券', qty: 1 }]), prize, drawn), /已抽出 2 份/)
  assert.match(checkGiftItems(withItems([{ id: 'a', name: '保溫杯', qty: 1 }]), prize, drawn), /不能從清單移除/)
  assert.match(checkGiftItems({ ...prize, giftItems: undefined }, prize, drawn), /不能切換/)
  assert.match(checkGiftItems({ ...plain, giftItems: prize.giftItems }, plain, [rec(undefined, '禮盒', 'p4')]), /不能切換/)
})

test('批次貼上可辨識數量，且不會誤拆品名', () => {
  const got = parseGiftLines('保溫杯\r\n咖啡禮券 x3\n\n毛巾×2\n滑鼠*5\n行動電源\t4\niPhone X\nPS5\n禮券 1000\nMAX10 耳機')
  assert.deepEqual(got.map((g) => [g.name, g.qty]), [
    ['保溫杯', 1], ['咖啡禮券', 3], ['毛巾', 2], ['滑鼠', 5], ['行動電源', 4],
    ['iPhone X', 1], ['PS5', 1], ['禮券 1000', 1], ['MAX10 耳機', 1],
  ])
})

test('外部資料：壞項目會被過濾，重複 id 會重新配發', () => {
  assert.equal(normalizeGiftItems(undefined), undefined)
  assert.equal(normalizeGiftItems([{ name: '' }, null]), undefined)
  const got = normalizeGiftItems([{ id: 'a', name: 'A', qty: 'x' }, { id: 'a', name: 'B', qty: 2.7 }])
  assert.deepEqual(got.map((g) => g.qty), [1, 2])
  assert.notEqual(got[0].id, got[1].id)
})

test('版面：顯示獎品時 19 人仍一頁放得下，且卡片高度含兩行獎品', () => {
  for (const [width, height] of [[1280, 560], [1366, 620], [1840, 900], [2480, 1240]]) {
    const l = computeStageWallLayout({ count: 19, width, height, isWinners: true, mode: 'showcase', hasGift: true })
    assert.equal(l.pageCount, 1, `${width}x${height}`)
    const line = (px) => Math.ceil(px * 1.35)
    const card = l.avatarSize + l.deptMarginTop + line(l.deptFontSize) + (l.hideId ? 0 : 2 + line(l.idFontSize)) + 4 + Math.ceil(l.giftFontSize * 2.6)
    assert.ok(l.rows * card + (l.rows - 1) * l.gapY <= height, `${width}x${height}`)
  }
})
