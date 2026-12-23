import test from 'node:test'
import assert from 'node:assert/strict'
import { computeStageWallLayout, showcaseMinAvatarFor } from '../src/lib/stageLayout.ts'

function estimatedTotalHeight(layout) {
  const deptH = Math.ceil(layout.deptFontSize * 1.35)
  const idH = layout.hideId ? 0 : 2 + Math.ceil(layout.idFontSize * 1.35)
  const cardH = layout.avatarSize + layout.deptMarginTop + deptH + idH
  return layout.rows * cardH + (layout.rows - 1) * layout.gapY
}

function estimatedTotalWidth(layout) {
  return layout.cols * layout.cardWidth + (layout.cols - 1) * layout.gapX
}

test('無效尺寸或 0 席位時返回 null 交由 CSS 備援', () => {
  assert.equal(computeStageWallLayout({ count: 0, width: 1200, height: 600, isWinners: true }), null)
  assert.equal(computeStageWallLayout({ count: 5, width: 0, height: 600, isWinners: true }), null)
  assert.equal(computeStageWallLayout({ count: 5, width: 1200, height: 0, isWinners: true }), null)
})

test('常規舞台 mode=stage：1~3 人在 720p 視窗不裁切，1080p 飽滿展示', () => {
  for (const count of [1, 2, 3]) {
    const win720 = computeStageWallLayout({
      count,
      width: 760,
      height: 280,
      isWinners: true,
      isGrandDone: count === 1,
      mode: 'stage',
    })
    assert.ok(win720)
    assert.equal(win720.scrollable, false)
    assert.equal(win720.rows, 1)
    assert.equal(win720.cols, count)
    assert.equal(win720.hideId, true)
    assert.ok(estimatedTotalWidth(win720) <= 760 - 20)
    assert.ok(estimatedTotalHeight(win720) <= 280 - (count === 1 ? 40 : 20))
  }

  const grand1080 = computeStageWallLayout({
    count: 1,
    width: 1490,
    height: 680,
    isWinners: true,
    isGrandDone: true,
    mode: 'stage',
  })
  assert.ok(grand1080)
  assert.equal(grand1080.avatarSize, 320)
})

test('全螢幕名單 mode=showcase：按螢幕寬高自動分行，1~30 人大幅鋪滿螢幕且清晰醒目', () => {
  // 1920x1080 無按鈕全螢幕視口（約 1840x950）
  const s1 = computeStageWallLayout({ count: 1, width: 1840, height: 950, isWinners: true, isGrandDone: true, mode: 'showcase' })
  assert.equal(s1.avatarSize, 420)
  assert.equal(s1.pageCount, 1)

  const s5 = computeStageWallLayout({ count: 5, width: 1840, height: 950, isWinners: true, mode: 'showcase' })
  assert.equal(s5.rows, 1)
  assert.equal(s5.cols, 5)
  assert.ok(s5.avatarSize >= 250)

  const s10 = computeStageWallLayout({ count: 10, width: 1840, height: 950, isWinners: true, mode: 'showcase' })
  assert.equal(s10.rows, 2)
  assert.equal(s10.cols, 5)
  assert.equal(s10.pageCount, 1)
  assert.ok(s10.avatarSize >= 220, `10人在1080p全螢幕應 >=220px，實得 ${s10.avatarSize}px`)

  const s30 = computeStageWallLayout({ count: 30, width: 1840, height: 950, isWinners: true, mode: 'showcase' })
  assert.equal(s30.pageCount, 1)
  assert.equal(s30.scrollable, false)
  assert.ok(s30.avatarSize >= 135, `30人在1080p全螢幕應 >=135px，實得 ${s30.avatarSize}px`)
  assert.equal(s30.cols, Math.ceil(30 / s30.rows))

  // 1440x900 視窗全螢幕視口（約 1360x780）：30 人也能自動選最優行數且 >= 110px
  const s30_900 = computeStageWallLayout({ count: 30, width: 1360, height: 780, isWinners: true, mode: 'showcase' })
  assert.equal(s30_900.pageCount, 1)
  assert.ok(s30_900.avatarSize >= 110, `30人在900p全螢幕應 >=110px，實得 ${s30_900.avatarSize}px`)
  assert.ok(estimatedTotalWidth(s30_900) <= 1360 - 20)
  assert.ok(estimatedTotalHeight(s30_900) <= 780 - 20)
})

test('全螢幕名單 mode=showcase：超多人一個畫面無法保證大字號時自動均衡分頁而非壓成小螞蟻', () => {
  // 1920x1080 全螢幕一次展示 100 人：保底頭像 >= 96px，自動均衡分頁且無捲軸
  const min1080 = showcaseMinAvatarFor(1840, 950)
  assert.equal(min1080, 96)

  const s100 = computeStageWallLayout({ count: 100, width: 1840, height: 950, isWinners: true, mode: 'showcase' })
  assert.ok(s100)
  assert.ok(s100.pageCount >= 2, `100人應自動分頁保持大字號，實得 pageCount=${s100.pageCount}`)
  assert.equal(s100.scrollable, false)
  assert.ok(s100.avatarSize >= min1080, `分頁後每頁頭像應 >= ${min1080}px，實得 ${s100.avatarSize}px`)
  assert.equal(s100.perPage, Math.ceil(100 / s100.pageCount))
  assert.equal(s100.cols, Math.ceil(s100.perPage / s100.rows))
  assert.ok(estimatedTotalWidth(s100) <= 1840 - 20)
  assert.ok(estimatedTotalHeight(s100) <= 950 - 20)

  // 1280x720 視窗展示 60 人：同樣保持 >= 82px 自動均衡分頁
  const s60_720 = computeStageWallLayout({ count: 60, width: 1220, height: 610, isWinners: true, mode: 'showcase' })
  assert.ok(s60_720.pageCount >= 2)
  assert.equal(s60_720.scrollable, false)
  assert.ok(s60_720.avatarSize >= showcaseMinAvatarFor(1220, 610))
})

test('全解析度遍歷驗證：不越界且無孤兒尾行', () => {
  const viewports = [
    { name: '720p全螢幕名單', width: 1220, height: 610, mode: 'showcase' },
    { name: '900p全螢幕名單', width: 1360, height: 780, mode: 'showcase' },
    { name: '1080p全螢幕名單', width: 1840, height: 950, mode: 'showcase' },
    { name: '2K全螢幕名單', width: 2440, height: 1260, mode: 'showcase' },
    { name: '720p常規舞台', width: 760, height: 300, mode: 'stage' },
  ]
  const counts = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 30, 50, 80]

  for (const vp of viewports) {
    for (const count of counts) {
      const layout = computeStageWallLayout({
        count,
        width: vp.width,
        height: vp.height,
        isWinners: true,
        mode: vp.mode,
      })
      assert.ok(layout, `${vp.name} count=${count}`)
      assert.ok(layout.wallMaxWidth <= vp.width)
      if (!layout.scrollable) {
        assert.equal(layout.cols, Math.ceil(layout.perPage / layout.rows), `${vp.name} count=${count}`)
        assert.ok(estimatedTotalWidth(layout) <= vp.width - 20, `${vp.name} width overflow count=${count}`)
        assert.ok(estimatedTotalHeight(layout) <= vp.height - 20, `${vp.name} height overflow count=${count}`)
      }
    }
  }
})
