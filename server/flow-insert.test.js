import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'

async function loadFlowLib() {
  const esbuild = await import('esbuild')
  const built = await esbuild.build({
    entryPoints: [path.resolve('src/lib/flow.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  })
  const modUrl = `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`
  return import(modUrl)
}

function makeDeckStep(count = 12, title = '年會流程測試', pptxAssetId = 'deck-pptx-1') {
  const pages = Array.from({ length: count }, (_, index) => ({
    assetId: `slide-${index + 1}`,
    pptxAssetId,
    pptxPage: index + 1,
  }))
  return {
    id: 'step-ppt-1',
    title,
    kind: 'slides',
    slideAssetIds: pages.map((page) => page.assetId),
    sourcePages: pages,
    pptxAssetId,
    nativePlayback: true,
    startSlideIndex: 0,
    prizeId: null,
  }
}

test('inserting a lottery step inside a full PPT splits slides cleanly and supports repeated splits', async () => {
  const {
    insertStepInSlideStep,
    nativeDeckOf,
    nativePageOf,
    adjacentFlowPosition,
  } = await loadFlowLib()

  const initialStep = makeDeckStep(12)
  const initialFlow = {
    steps: [initialStep],
    activeStepId: initialStep.id,
    slideIndex: 7, // 原 P8
    decks: [{ id: 'd1', name: '年會流程測試', pptxAssetId: 'deck-pptx-1', pages: initialStep.sourcePages }],
  }

  let seq = 100
  const nextId = () => `step-gen-${++seq}`

  // 第一次：在第 5 頁（原 P5）後插入三等獎
  const lottery1 = { id: 'lot-3', title: '抽獎 · 三等獎', kind: 'lottery', slideAssetIds: [], sourcePages: [], pptxAssetId: null, nativePlayback: false, startSlideIndex: 0, prizeId: 'p4' }
  const first = insertStepInSlideStep(initialFlow, 'step-ppt-1', 5, lottery1, nextId)
  assert.equal(first.flow.steps.length, 3)
  assert.equal(first.flow.steps[0].title, '年會流程測試 · 第 1–5 頁')
  assert.equal(first.flow.steps[1].id, 'lot-3')
  assert.equal(first.flow.steps[2].title, '年會流程測試 · 第 6–12 頁')
  assert.equal(first.focusStepId, first.flow.steps[2].id)

  // 原大螢幕停在原 P8（index=7），拆分後應無縫遷到後半段 index=2（依然是原 P8）
  assert.equal(first.flow.activeStepId, first.flow.steps[2].id)
  assert.equal(first.flow.slideIndex, 2)
  assert.equal(nativePageOf(first.flow.steps[2], first.flow.slideIndex), 8)
  assert.equal(nativeDeckOf(first.flow.steps[0]), 'deck-pptx-1')
  assert.equal(nativeDeckOf(first.flow.steps[2]), 'deck-pptx-1')

  // 第二次：繼續在後半段第 2 頁後（原 P7 後）插入二等獎，標題不應套娃
  const lottery2 = { id: 'lot-2', title: '抽獎 · 二等獎', kind: 'lottery', slideAssetIds: [], sourcePages: [], pptxAssetId: null, nativePlayback: false, startSlideIndex: 0, prizeId: 'p3' }
  const second = insertStepInSlideStep(first.flow, first.flow.steps[2].id, 2, lottery2, nextId)
  assert.equal(second.flow.steps.length, 5)
  assert.deepEqual(
    second.flow.steps.map((s) => s.title),
    [
      '年會流程測試 · 第 1–5 頁',
      '抽獎 · 三等獎',
      '年會流程測試 · 第 6–7 頁',
      '抽獎 · 二等獎',
      '年會流程測試 · 第 8–12 頁',
    ],
  )
  assert.equal(nativePageOf(second.flow.steps[2], 0), 6)
  assert.equal(nativePageOf(second.flow.steps[4], 0), 8)
  // 原 P8 應順延遷到第三段第 0 屏
  assert.equal(second.flow.activeStepId, second.flow.steps[4].id)
  assert.equal(second.flow.slideIndex, 0)

  // 邊界翻頁串聯：P5 下一頁 → 三等獎；三等獎下一頁 → P6；P6 上一頁 → 三等獎
  const atP5 = { ...second.flow, activeStepId: second.flow.steps[0].id, slideIndex: 4 }
  assert.deepEqual(adjacentFlowPosition(atP5, 1), { id: 'lot-3', slideIndex: 0 })
  const atLot3 = { ...second.flow, activeStepId: 'lot-3', slideIndex: 0 }
  assert.deepEqual(adjacentFlowPosition(atLot3, 1), { id: second.flow.steps[2].id, slideIndex: 0 })
  const atP6 = { ...second.flow, activeStepId: second.flow.steps[2].id, slideIndex: 0 }
  assert.deepEqual(adjacentFlowPosition(atP6, -1), { id: 'lot-3', slideIndex: 0 })
})

test('inserting at PPT start or end does not split the slide step, and adjacent segments can merge back', async () => {
  const {
    insertStepInSlideStep,
    canMergeWithNextSlideStep,
    mergeAdjacentSlideSteps,
    nativePageOf,
  } = await loadFlowLib()

  const step = makeDeckStep(6)
  const baseFlow = { steps: [step], activeStepId: step.id, slideIndex: 0, decks: [] }
  const interlude = { id: 'int-1', title: '開場過場', kind: 'interlude', slideAssetIds: [], sourcePages: [], pptxAssetId: null, nativePlayback: false, startSlideIndex: 0, prizeId: null }

  // 插在開頭（0）：不拆分
  const before = insertStepInSlideStep(baseFlow, step.id, 0, interlude, () => 'unused')
  assert.deepEqual(before.flow.steps.map((s) => s.id), ['int-1', 'step-ppt-1'])
  assert.equal(before.flow.steps[1].slideAssetIds.length, 6)

  // 插在末尾（6）：不拆分
  const after = insertStepInSlideStep(baseFlow, step.id, 6, { ...interlude, id: 'int-2' }, () => 'unused')
  assert.deepEqual(after.flow.steps.map((s) => s.id), ['step-ppt-1', 'int-2'])
  assert.equal(after.flow.steps[0].slideAssetIds.length, 6)

  // 拆分後刪掉中間環節，再合併回完整 6 頁並保持啟用頁碼
  const split = insertStepInSlideStep(baseFlow, step.id, 3, { ...interlude, id: 'int-mid' }, () => 'step-ppt-2')
  const withoutMiddle = {
    ...split.flow,
    steps: split.flow.steps.filter((s) => s.id !== 'int-mid'),
    activeStepId: 'step-ppt-2',
    slideIndex: 1, // 原 P5
  }
  assert.equal(canMergeWithNextSlideStep(withoutMiddle.steps, 0), true)
  const merged = mergeAdjacentSlideSteps(withoutMiddle, 0)
  assert.equal(merged.steps.length, 1)
  assert.equal(merged.steps[0].title, '年會流程測試 · 第 1–6 頁')
  assert.equal(merged.steps[0].slideAssetIds.length, 6)
  assert.equal(merged.activeStepId, 'step-ppt-1')
  assert.equal(merged.slideIndex, 4)
  assert.equal(nativePageOf(merged.steps[0], merged.slideIndex), 5)
})

test('full PPT splits into single-slide steps sharing one pptxAssetId and supports inserting flows anywhere', async () => {
  const {
    buildSingleSlideSteps,
    expandStepToSingleSlides,
    insertStepsAt,
    findAdjacentSameDeckStep,
    nativeDeckOf,
    nativePageOf,
    adjacentFlowPosition,
  } = await loadFlowLib()

  const pages = Array.from({ length: 12 }, (_, idx) => ({
    assetId: `s-${idx + 1}`,
    pptxAssetId: 'shared-deck-1',
    pptxPage: idx + 1,
  }))
  let seq = 0
  const nextId = () => `step-${++seq}`

  // 1. 匯入完整 12 頁 PPT → 切成 12 張單頁步驟，且全部共享同一份 pptxAssetId
  const singleSteps = buildSingleSlideSteps('年會流程測試', pages, 'shared-deck-1', nextId, true)
  assert.equal(singleSteps.length, 12)
  for (let i = 0; i < 12; i += 1) {
    assert.equal(singleSteps[i].slideAssetIds.length, 1)
    assert.equal(singleSteps[i].title, `年會流程測試 · 第 ${i + 1} 頁`)
    assert.equal(nativeDeckOf(singleSteps[i]), 'shared-deck-1')
    assert.equal(nativePageOf(singleSteps[i], 0), i + 1)
  }

  // 2. 在第 5 頁後插入「抽獎 · 三等獎」，在第 7 頁後插入「抽獎 · 二等獎」
  let flow = { steps: singleSteps, activeStepId: singleSteps[0].id, slideIndex: 0, decks: [] }
  const lot3 = { id: 'lot-3', title: '抽獎 · 三等獎', kind: 'lottery', slideAssetIds: [], sourcePages: [], pptxAssetId: null, nativePlayback: false, startSlideIndex: 0, prizeId: 'p4' }
  const lot2 = { id: 'lot-2', title: '抽獎 · 二等獎', kind: 'lottery', slideAssetIds: [], sourcePages: [], pptxAssetId: null, nativePlayback: false, startSlideIndex: 0, prizeId: 'p3' }
  flow = insertStepsAt(flow, 5, [lot3])
  flow = insertStepsAt(flow, 8, [lot2])
  assert.equal(flow.steps.length, 14)
  assert.equal(flow.steps[4].title, '年會流程測試 · 第 5 頁')
  assert.equal(flow.steps[5].id, 'lot-3')
  assert.equal(flow.steps[6].title, '年會流程測試 · 第 6 頁')
  assert.equal(flow.steps[7].title, '年會流程測試 · 第 7 頁')
  assert.equal(flow.steps[8].id, 'lot-2')
  assert.equal(flow.steps[9].title, '年會流程測試 · 第 8 頁')

  // 3. 翻頁器同步：在 P1 時翻到 P4 同步到第 4 步，但不會越過中間的三等獎同步到 P6
  const syncP4 = findAdjacentSameDeckStep(flow.steps, 0, 'shared-deck-1', 4)
  assert.equal(syncP4?.step.title, '年會流程測試 · 第 4 頁')
  const blockedP6 = findAdjacentSameDeckStep(flow.steps, 0, 'shared-deck-1', 6)
  assert.equal(blockedP6, null)

  // 4. 翻頁邊界：P5 下一頁進入三等獎，三等獎下一頁進入 P6
  assert.deepEqual(adjacentFlowPosition({ ...flow, activeStepId: flow.steps[4].id, slideIndex: 0 }, 1), { id: 'lot-3', slideIndex: 0 })
  assert.deepEqual(adjacentFlowPosition({ ...flow, activeStepId: 'lot-3', slideIndex: 0 }, 1), { id: flow.steps[6].id, slideIndex: 0 })

  // 5. 舊多頁 PPT 環節一鍵拆成單頁，並保留啟用頁
  const multi = makeDeckStep(4, '舊環節', 'old-deck')
  const expanded = expandStepToSingleSlides({ steps: [multi], activeStepId: multi.id, slideIndex: 2, decks: [] }, multi.id, nextId)
  assert.equal(expanded.steps.length, 4)
  assert.equal(expanded.activeStepId, expanded.steps[2].id)
  assert.equal(expanded.slideIndex, 0)
  assert.equal(nativePageOf(expanded.steps[2], 0), 3)
})
