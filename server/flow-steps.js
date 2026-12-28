/**
 * 伺服器端查找流程環節（規則與 src/lib/flow.ts 的 activeFlowStep、useStore.ts 的 normalizeFlow 一致）。
 *
 * 有些環節不在存檔的 steps 裡，是各裝置讀取時自行補上的，這裡要認得同樣的代號：
 *   - `deck:<id>`       直接播放素材庫裡的 PPT
 *   - `prize-<獎項 id>`  還沒有裝置存過流程（prizesLoaded 未設）時，替沒排進流程的獎項補上的抽獎環節
 *   - `ending`          還沒有裝置存過流程（endingLoaded 未設）時補上的抽獎結束頁
 */

const DECK_PREFIX = 'deck:'
const DERIVED_DECK_PREFIX = 'deck:deck-'
const PRIZE_PREFIX = 'prize-'
const ENDING_STEP_ID = 'ending'

function stepPrizeIds(step) {
  if (step?.kind === 'relay') return Array.isArray(step.relay?.prizeIds) ? step.relay.prizeIds : []
  return step?.kind === 'lottery' && step.prizeId ? [step.prizeId] : []
}

/** 回傳環節（至少含 id 與 kind）；找不到時回傳 null */
export function findFlowStep(flow, prizes, id) {
  if (!flow || typeof id !== 'string' || !id) return null
  const steps = Array.isArray(flow.steps) ? flow.steps.filter(Boolean) : []
  const step = steps.find((item) => item.id === id)
  if (step) return step

  const decks = Array.isArray(flow.decks) ? flow.decks.filter(Boolean) : []
  if (decks.some((deck) => `${DECK_PREFIX}${deck.id}` === id)) return { id, kind: 'slides' }
  // 舊資料的素材庫是從 PPT 環節推得的（deck-<PPTX 檔案 id>），還沒寫進 decks
  if (id.startsWith(DERIVED_DECK_PREFIX)) {
    const assetId = id.slice(DERIVED_DECK_PREFIX.length)
    if (steps.some((item) => item.kind === 'slides' && item.pptxAssetId === assetId)) return { id, kind: 'slides' }
  }

  if (!flow.endingLoaded && id === ENDING_STEP_ID && !steps.some((item) => item.kind === 'ending')) return { id, kind: 'ending' }

  if (!flow.prizesLoaded && id.startsWith(PRIZE_PREFIX)) {
    const prizeId = id.slice(PRIZE_PREFIX.length)
    const placed = new Set(steps.flatMap(stepPrizeIds))
    if (!placed.has(prizeId) && prizes.some((prize) => prize.id === prizeId)) return { id, kind: 'lottery', prizeId }
  }
  return null
}
