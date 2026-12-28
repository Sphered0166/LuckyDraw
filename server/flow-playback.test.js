import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { activeFlowStep, adjacentFlowPosition, deckPlaybackId, nativeDeckOf, nativePageOf } from '../src/lib/flow.ts'

test('direct PPT playback exposes all original pages without adding flow steps', () => {
  const deck = {
    id: 'annual', name: 'Annual', pptxAssetId: 'annual.pptx',
    pages: Array.from({ length: 31 }, (_, index) => ({ assetId: `${index + 1}.png`, pptxAssetId: 'annual.pptx', pptxPage: index + 1 })),
  }
  const flow = { steps: [], decks: [deck], activeStepId: deckPlaybackId(deck), slideIndex: 14 }
  const active = activeFlowStep(flow)
  assert.equal(flow.steps.length, 0)
  assert.equal(active.slideAssetIds.length, 31)
  assert.equal(nativeDeckOf(active), 'annual.pptx')
  assert.equal(nativePageOf(active, flow.slideIndex), 15)
  assert.deepEqual(adjacentFlowPosition(flow, 1), { id: deckPlaybackId(deck), slideIndex: 15 })
  assert.equal(adjacentFlowPosition({ ...flow, slideIndex: 30 }, 1), null)
})

test('single page cues share the same source deck and retain original page numbers', () => {
  const flow = {
    activeStepId: 'page31', slideIndex: 0,
    steps: [1, 15, 31].map((page) => ({
      id: `page${page}`, kind: 'slides', title: `${page}`, prizeId: null,
      pptxAssetId: 'annual.pptx', nativePlayback: true, slideAssetIds: [`${page}.png`],
      sourcePages: [{ assetId: `${page}.png`, pptxAssetId: 'annual.pptx', pptxPage: page }],
    })),
  }
  const step = activeFlowStep(flow)
  assert.equal(nativeDeckOf(step), 'annual.pptx')
  assert.equal(nativePageOf(step, 0), 31)
})

test('direct page 31 survives store normalization and remote sync without duplicating flow steps', async () => {
  const { build } = await import('esbuild')
  const bundled = await build({
    entryPoints: [fileURLToPath(new URL('../src/store/useStore.ts', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'esm',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const { useStore } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`)
  const state = useStore.getState()
  const originalPrize = state.selectedPrizeId
  const originalBatch = state.batch
  const deck = {
    id: 'annual', name: 'Annual', pptxAssetId: 'annual.pptx',
    pages: Array.from({ length: 31 }, (_, index) => ({ assetId: `${index + 1}.png`, pptxAssetId: 'annual.pptx', pptxPage: index + 1 })),
  }
  state.setFlow({
    activeStepId: null, slideIndex: 0, prizesLoaded: true, endingLoaded: true, decks: [deck],
    steps: [{ id: 'lottery', kind: 'lottery', title: 'Lottery', slideAssetIds: [], prizeId: originalPrize }],
  })
  state.activateFlowStep(deckPlaybackId(deck), 30)
  const persisted = JSON.parse(JSON.stringify(useStore.getState().flow))
  state.applyRemote({ flow: persisted })
  assert.equal(useStore.getState().flow.activeStepId, deckPlaybackId(deck))
  assert.equal(useStore.getState().flow.slideIndex, 30)
  assert.equal(useStore.getState().flow.steps.length, 1)
  assert.equal(useStore.getState().selectedPrizeId, originalPrize)
  assert.equal(useStore.getState().batch, originalBatch)
  state.activateFlowStep(null)
  assert.equal(useStore.getState().flow.activeStepId, null)
  assert.equal(useStore.getState().flow.decks[0].pages.length, 31)
})

test('lottery screen stays a lottery screen while PPT is selected; slides use their own view', async () => {
  const { build } = await import('esbuild')
  const bundled = await build({
    stdin: {
      contents: `export { useStore } from './src/store/useStore.ts';
        export { default as StagePage } from './src/routes/StagePage.tsx';
        export { default as PresentationPage } from './src/routes/PresentationPage.tsx';
        export { MemoryRouter } from 'react-router-dom';
        export { createElement } from 'react';
        export { renderToString } from 'react-dom/server.browser';`,
      resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts',
    },
    bundle: true, write: false, platform: 'browser', format: 'esm',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const view = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`)
  view.useStore.getState().setFlow({
    activeStepId: 'ppt', slideIndex: 0,
    steps: [{ id: 'ppt', title: 'PPT', kind: 'slides', slideAssetIds: ['slide.png'], prizeId: null }],
  })
  const lottery = view.renderToString(view.createElement(view.MemoryRouter, null, view.createElement(view.StagePage)))
  assert.match(lottery, /class="stage-page phase-idle/)
  assert.doesNotMatch(lottery, /presentation-stage|presentation-controls|上一頁或上一環節/)
  const presentation = view.renderToString(view.createElement(view.PresentationPage))
  assert.match(presentation, /class="presentation-stage/)
  assert.doesNotMatch(presentation, /name-wall|draw-button/)
})
