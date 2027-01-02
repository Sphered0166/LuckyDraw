/**
 * 大螢幕推進流程：抽完的環節可以直接到下一環節；重開程式後從上次的進度接續，不是從第一步重來；
 * 還沒選獎項的抽獎環節不會拿上一個獎項來抽。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { drawItemStatus } from '../src/lib/flow.ts'
import { advanceText, canMoveOn, flowAdvance, flowStart, isStandby, isUnassignedDraw, nextDrawIndex, nextFlowStep, nothingToDraw, resumeFlowStep } from '../src/lib/flowAdvance.ts'

const base = { title: '', slideAssetIds: [], sourcePages: [], pptxAssetId: null, nativePlayback: false, prizeId: null }
const slides = (id) => ({ ...base, id, kind: 'slides', title: id })
const lottery = (id, prizeId) => ({ ...base, id, kind: 'lottery', prizeId })
const relay = (id, prizeIds) => ({ ...base, id, kind: 'relay', relay: { order: 'list', zone: null, prizeIds } })

/** 開場簡報 → 三等獎 → 過場 → 二等獎 → 接力（兩個獎）→ 頭獎 → 謝幕 */
const steps = [slides('open'), lottery('L-c', 'c'), { ...slides('show'), kind: 'interlude' }, lottery('L-b', 'b'), relay('R', ['x', 'y']), lottery('L-a', 'a'), slides('end')]
const TOTAL = { a: 1, b: 10, c: 30, x: 2, y: 3 }
/** drawn：各獎項已經抽出幾份 */
const resume = (drawn, list = steps) => resumeFlowStep({ steps: list }, (id) => ({ used: drawn[id] ?? 0, left: TOTAL[id] - (drawn[id] ?? 0) }))?.id ?? null

test('下一環節：目前環節的下一步；最後一步或不在流程中時沒有', () => {
  assert.equal(nextFlowStep({ steps, activeStepId: 'open' }).id, 'L-c')
  assert.equal(nextFlowStep({ steps, activeStepId: 'L-a' }).id, 'end')
  assert.equal(nextFlowStep({ steps, activeStepId: 'end' }), null)
  assert.equal(nextFlowStep({ steps, activeStepId: null }), null)
  assert.equal(nextFlowStep({ steps, activeStepId: '已刪除' }), null)
})

test('接續流程：還沒抽過任何獎就從第一步開始', () => {
  assert.equal(resume({}), 'open')
})

test('接續流程：抽到一半的環節接著抽', () => {
  assert.equal(resume({ c: 10 }), 'L-c')
  assert.equal(resume({ c: 30, b: 4 }), 'L-b')
  assert.equal(resume({ c: 30, b: 10, x: 2 }), 'R', '接力的兩個獎只抽完一個')
})

test('接續流程：上一個抽獎環節抽完了，從它的下一步開始（中間的簡報、過場不跳過）', () => {
  assert.equal(resume({ c: 30 }), 'show')
  assert.equal(resume({ c: 30, b: 10 }), 'R')
  assert.equal(resume({ c: 30, b: 10, x: 2, y: 3 }), 'L-a')
})

test('接續流程：全部抽完時到最後一個抽獎環節之後；後面沒有環節就是流程結束', () => {
  const all = { c: 30, b: 10, x: 2, y: 3, a: 1 }
  assert.equal(resume(all), 'end')
  assert.equal(resume(all, steps.slice(0, -1)), null)
})

test('接續流程：先跳去抽了後面的獎，前面的還沒抽時仍從頭開始', () => {
  assert.equal(resume({ a: 1 }), 'open')
  assert.equal(resume({ c: 30, a: 1 }), 'show')
})

test('接續流程：沒有抽獎環節的流程從第一步開始；空的流程沒有', () => {
  assert.equal(resume({}, [slides('s1'), slides('s2')]), 's1')
  assert.equal(resume({}, []), null)
})

test('還沒選獎項的抽獎環節：認得出來，接續流程時不當成抽獎環節', () => {
  assert.equal(isUnassignedDraw(lottery('L', null)), true)
  assert.equal(isUnassignedDraw(lottery('L', 'c')), false)
  assert.equal(isUnassignedDraw(slides('s')), false)
  assert.equal(isUnassignedDraw(null), false)
  assert.equal(resume({ c: 30 }, [lottery('L-c', 'c'), lottery('empty', null), lottery('L-b', 'b')]), 'empty')
})


test('接續流程：前面的獎項刻意沒抽完就往下走了（後面的獎已經開抽），不會跳回去', () => {
  assert.equal(resume({ c: 29 }), 'L-c', '後面都還沒抽：就是抽到一半')
  assert.equal(resume({ c: 29, b: 10 }), 'R')
  assert.equal(resume({ c: 29, b: 4 }), 'L-b')
  assert.equal(resume({ c: 30, b: 10, x: 2, y: 1, a: 1 }), 'end', '接力因為人不夠而剩下獎品')
  assert.equal(resume({ c: 29, a: 1 }), 'show', '三等獎算走過了，二等獎還沒抽')
})


const progress = (drawn) => (id) => ({ used: drawn[id] ?? 0, left: TOTAL[id] - (drawn[id] ?? 0) })
const advance = (drawn, activeStepId = null, list = steps) => flowAdvance({ steps: list, activeStepId }, progress(drawn))
const shape = (a) => ({ target: a.target?.id ?? null, inFlow: a.inFlow, resuming: a.resuming })

test('推進流程：在流程中是下一步；還沒進流程（剛重開、直接播放素材）時照抽獎進度接續', () => {
  assert.deepEqual(shape(advance({}, 'open')), { target: 'L-c', inFlow: true, resuming: false })
  assert.deepEqual(shape(advance({ c: 30 }, 'end')), { target: null, inFlow: true, resuming: false })
  assert.deepEqual(shape(advance({})), { target: 'open', inFlow: false, resuming: false }, '什麼都還沒抽：從第一步開始，不算接續')
  assert.deepEqual(shape(advance({ c: 30, b: 4 })), { target: 'L-b', inFlow: false, resuming: true })
  assert.deepEqual(shape(advance({ c: 30 }, '已刪除的環節')), { target: 'show', inFlow: false, resuming: true })
})

test('管理端與手機的開始按鈕：有進度就接續，沒有就從第一步；流程已經走完時從頭開始', () => {
  const start = (drawn, list = steps) => {
    const res = flowStart(advance(drawn, null, list), list)
    return [res.step?.id ?? null, res.label]
  }
  assert.deepEqual(start({}), ['open', '開始流程 →'])
  assert.deepEqual(start({ c: 30, b: 4 }), ['L-b', '接續流程 →'])
  const short = [slides('open'), lottery('L-a', 'a')]
  assert.deepEqual(start({ a: 1 }, short), ['open', '從頭開始 →'], '全部抽完、後面沒有環節：流程已經走完')
  assert.deepEqual(start({}, []), [null, '開始流程 →'])
})

test('選中的獎項沒排進流程：停在過場時是推進流程，不會抽它；單獨抽完後接得回流程，不會卡住', () => {
  const interlude = steps[2]
  assert.equal(isStandby('idle', interlude, false), true, '停在過場，選中的獎項沒排進流程')
  assert.equal(isStandby('idle', interlude, true), true)
  assert.equal(isStandby('idle', null, true), true, '流程還沒開始')
  assert.equal(isStandby('idle', null, false), false, '主持人選了沒排進流程的獎項：可以單獨抽')
  assert.equal(isStandby('idle', lottery('blank', null), false), true, '環節還沒選獎項')
  assert.equal(isStandby('idle', steps[1], true), false)
  assert.equal(isStandby('done', interlude, true), false)

  // 三等獎抽完後，主持人另外抽完了沒排進流程的加碼獎（或揭曉時環節被刪掉）：接著三等獎的下一步
  const { target } = advance({ c: 30 })
  const at = { phase: 'done', canDraw: false, step: null, prizeId: 'extra', target }
  assert.equal(target.id, 'show')
  assert.equal(canMoveOn(at), true, '揭曉畫面')
  assert.equal(canMoveOn({ ...at, phase: 'idle' }), true, '待機畫面')
  assert.equal(canMoveOn({ ...at, canDraw: true }), false, '還有名額：繼續抽')
  assert.equal(canMoveOn({ ...at, phase: 'rolling' }), false)
  assert.equal(canMoveOn({ ...at, target: null }), false, '流程已經走完')
  assert.equal(canMoveOn({ ...at, step: steps[1], prizeId: 'c' }), true, '在自己的環節抽完')
  assert.equal(canMoveOn({ ...at, step: steps[1] }), false, '環節的獎項不是選中的獎項')
})

test('控制台與手機：停在沒有東西可抽的環節時只能推進流程，按鈕文字和大螢幕一致', () => {
  const ending = { ...base, id: 'ending', kind: 'ending' }
  for (const step of [steps[0], steps[2], steps[4], ending, lottery('blank', null)]) assert.equal(nothingToDraw(step), true, step.id)
  assert.equal(nothingToDraw(steps[1]), false, '選好獎項的抽獎環節')

  assert.equal(advanceText(advance({ c: 10 }, 'show'), steps[2]), '下一環節 →')
  assert.equal(advanceText(advance({}), null), '開始流程 →')
  assert.equal(advanceText(advance({ c: 30 }), null), '接續流程 →')
  assert.equal(advanceText(advance({ c: 30 }, 'deck:x'), slides('deck:x')), '下一環節 →', '直接播放素材庫的 PPT')
  assert.equal(advanceText(advance({}, 'ending', [lottery('L-a', 'a'), ending]), ending), '流程已結束')
  assert.equal(advanceText(advance({}, 'L-a', [lottery('L-a', 'a'), ending]), steps[5]), '結束抽獎 →')
})

test('大螢幕按 ↑ / ↓：停在過場時找前後最近的抽獎環節，不是跳到清單頭尾', () => {
  /** 清單：流程的抽獎環節，最後面是沒排進流程的加碼獎 */
  const items = [...steps.filter((x) => x.kind === 'lottery' || x.kind === 'relay'), null]
  const go = (activeStepId, delta) => {
    const list = items.map((step) => ({ step, active: !!step && step.id === activeStepId }))
    return items[nextDrawIndex(list, { steps, activeStepId }, delta)]?.id ?? '加碼獎'
  }
  assert.deepEqual([go('show', 1), go('show', -1)], ['L-b', 'L-c'], '過場在三等獎與二等獎之間')
  assert.deepEqual([go('open', 1), go('open', -1)], ['L-c', '加碼獎'], '前面沒有抽獎環節：繞到最後')
  assert.deepEqual([go('end', 1), go('end', -1)], ['加碼獎', 'L-a'])
  assert.deepEqual([go('L-b', 1), go('L-b', -1)], ['R', 'L-c'], '在抽獎環節時照舊')
  assert.deepEqual([go(null, 1), go(null, -1)], ['L-c', '加碼獎'], '還沒進流程')
})

test('獎項切換的進度：接力沒抽完就結束，不能寫成已抽完', () => {
  assert.equal(drawItemStatus({ used: 1, limit: 3, done: true }), '已結束 1/3')
  assert.equal(drawItemStatus({ used: 3, limit: 3, done: true }), '已抽完')
  assert.equal(drawItemStatus({ used: 1, limit: 3, done: false }), '已抽 1/3')
})
