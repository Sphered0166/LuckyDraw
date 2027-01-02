/** 獎項設定與流程編排的分工：獎項自動排進流程，抽法、每輪人數、是否先顯示都記在流程的環節上 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test, { beforeEach } from 'node:test'
import { build } from 'esbuild'

const src = (rel) => path.resolve(import.meta.dirname, '../src', rel).replaceAll('\\', '/')
const bundle = await build({
  stdin: { contents: `export * from '${src('store/useStore.ts')}'; export * from '${src('lib/flow.ts')}'`, resolveDir: src(''), loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const app = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)
const { useStore, stepTitle, stepPrizeIds, setDrawMethod, setRelayConfig, takePrizeStep, unplacedPrizes } = app

const prize = (id, name, total) => ({ id, name, gift: '禮物', total, maxDraw: total })
const PRIZES = [prize('a', '特等獎', 1), prize('b', '二等獎', 10), prize('c', '三等獎', 30)]
const people = Array.from({ length: 50 }, (_, i) => ({ id: `e${i}`, name: `員工${i}`, dept: '部門' }))
const s = () => useStore.getState()
/** 流程的環節；固定排在最後的抽獎結束頁另外在 round-draw.test.js 測 */
const steps = () => s().flow.steps.filter((x) => x.kind !== 'ending')
const ids = () => steps().map((x) => stepPrizeIds(x).join('+') || x.kind)
let n = 0
const newId = () => `new-${++n}`
const load = (flow, extra = {}) => s().applyRemote({ people, prizes: PRIZES, records: [], selectedPrizeId: 'a', flow, ...extra })

beforeEach(() => {
  s().resetAll()
  load({ steps: [], activeStepId: null, slideIndex: 0 })
})

test('獎項自動排進流程，由小獎排到大獎，預設不顯示在大螢幕', () => {
  assert.deepEqual(ids(), ['c', 'b', 'a'])
  assert.ok(steps().every((x) => !x.show && x.kind === 'lottery'))
  const again = s().flow.steps.map((x) => x.id)
  load({ steps: [], activeStepId: null, slideIndex: 0 })
  assert.deepEqual(s().flow.steps.map((x) => x.id), again, '每台裝置各自補排的結果要一致')
})

test('舊流程：保留原有環節，只補缺的獎項，抄進標題的舊獎名改為跟著獎項', () => {
  load({ steps: [
    { id: '1', kind: 'lottery', title: '抽獎 · 新獎項', prizeId: 'c', slideAssetIds: [] },
    { id: '2', kind: 'lottery', title: '壓軸登場', prizeId: 'b', slideAssetIds: [] },
  ], activeStepId: null, slideIndex: 0 })
  assert.deepEqual(steps().map((x) => stepTitle(x, s().prizes)), ['三等獎', '壓軸登場', '特等獎'])
})

test('從流程移除的獎項不會自己跑回來；新增獎項自動排入，刪除獎項一併移除', () => {
  s().setFlow({ ...s().flow, steps: s().flow.steps.filter((x) => x.prizeId !== 'a') })
  s().applyRemote({ flow: JSON.parse(JSON.stringify(s().flow)) })
  assert.deepEqual(ids(), ['c', 'b'])
  assert.deepEqual(unplacedPrizes(s().flow, s().prizes).map((p) => p.id), ['a'])
  const added = s().addPrize()
  assert.deepEqual(ids(), [added.id, 'c', 'b'])
  s().savePrizes(s().prizes.map((p) => (p.id === added.id ? { ...p, name: '加碼獎' } : p)))
  assert.equal(stepTitle(s().flow.steps[0], s().prizes), '加碼獎')
  assert.ok(s().removePrize(added.id).ok)
  assert.deepEqual(ids(), ['c', 'b'])
})

test('單獨選獎項不會改動流程內容', () => {
  const [first] = s().flow.steps
  s().activateFlowStep(first.id)
  s().setSelectedPrize('a')
  assert.deepEqual(ids(), ['c', 'b', 'a'])
  assert.equal(s().flow.activeStepId, null)
  assert.equal(s().selectedPrizeId, 'a')
})

test('每輪人數：進入環節、清空記錄後都依環節設定，沒設定就是一次抽完', () => {
  const [c, b] = s().flow.steps
  s().setFlow({ ...s().flow, steps: s().flow.steps.map((x) => (x.id === c.id ? { ...x, batch: 8 } : x)) })
  s().activateFlowStep(c.id)
  assert.equal(s().batch, 8)
  s().clearRecords()
  assert.equal(s().batch, 8)
  s().activateFlowStep(b.id)
  assert.equal(s().batch, 10)
})

test('抽法切換與合併：同一個獎項不會排到兩處，也不會漏掉', () => {
  const [c] = s().flow.steps
  let flow = setDrawMethod({ ...s().flow, steps: steps().map((x) => ({ ...x, show: true })) }, c.id, 'list', newId)
  assert.deepEqual([flow.steps[0].kind, flow.steps[0].relay.order, flow.steps[0].relay.prizeIds, flow.steps[0].show], ['relay', 'list', ['c'], true])
  flow = setRelayConfig(flow, c.id, { ...flow.steps[0].relay, prizeIds: ['b', 'c'] }, newId)
  assert.deepEqual(flow.steps.map((x) => stepPrizeIds(x).join('+')), ['b+c', 'a'])
  const apart = setRelayConfig(flow, c.id, { ...flow.steps[0].relay, prizeIds: ['c'] }, newId)
  assert.deepEqual(apart.steps.map((x) => stepPrizeIds(x).join('+')), ['c', 'b', 'a'])
  const normal = setDrawMethod(flow, c.id, 'normal', newId)
  assert.deepEqual(normal.steps.map((x) => [x.kind, stepPrizeIds(x).join('+')]), [['lottery', 'b'], ['lottery', 'c'], ['lottery', 'a']])
  assert.equal(normal.steps[0].relay, undefined)
})

test('把獎項移到別處會帶著設定；正在進行的環節不能移', () => {
  const [c, b] = s().flow.steps
  const taken = takePrizeStep(s().flow, 'b')
  assert.equal(taken.step.id, b.id)
  assert.deepEqual(taken.flow.steps.map((x) => x.prizeId), ['c', 'a', null])
  assert.equal(takePrizeStep({ ...s().flow, activeStepId: c.id }, 'c'), null)
})

const withBatch = (flow, prizeId, batch) => ({ ...flow, steps: flow.steps.map((x) => (x.prizeId === prizeId ? { ...x, batch } : x)) })
const slides = { id: 'deck', kind: 'slides', title: '開場簡報', slideAssetIds: [] }

test('每輪人數：還沒進到該獎項的環節（剛啟動、停在簡報）也照流程設定', () => {
  const flow = withBatch({ ...s().flow, steps: [slides, ...s().flow.steps] }, 'c', 5)
  load({ ...flow, activeStepId: null }, { selectedPrizeId: 'c' })
  s().syncBatchToPrize()
  assert.equal(s().batch, 5, '沒有進行中的環節')
  s().activateFlowStep('deck')
  s().syncBatchToPrize()
  assert.equal(s().batch, 5, '停在簡報環節')
  s().setSelectedPrize('b')
  assert.equal(s().batch, 10, '沒設定每輪人數的獎項仍是一次抽完')
})

test('每輪人數：改了流程設定，選中獎項的本輪人數立刻跟著改；別台同步過來的以存檔的數字為準', () => {
  load(s().flow, { selectedPrizeId: 'c' })
  assert.equal(s().batch, 30)
  s().setFlow(withBatch(s().flow, 'c', 6))
  assert.equal(s().batch, 6, '本機修改')
  s().applyRemote({ flow: withBatch(JSON.parse(JSON.stringify(s().flow)), 'c', 4), batch: 4 })
  assert.equal(s().batch, 4, '別台裝置修改後，流程與本輪人數一起同步過來')
  s().stepBatch(-1)
  s().setFlow(withBatch(s().flow, 'b', 2))
  assert.equal(s().batch, 3, '改的是別的獎項：保留手動調過的人數')
})

test('每輪人數：存檔裡的本輪人數和流程設定不一致時，同步照存檔的數字，要求對齊才改成流程設定', () => {
  const flow = withBatch(JSON.parse(JSON.stringify(s().flow)), 'c', 5)
  load(flow, { selectedPrizeId: 'c', batch: 30 })
  load(flow, { selectedPrizeId: 'c', batch: 30 })
  assert.equal(s().batch, 30, '同步只照存檔的數字，不自己改')
  s().syncBatchToPrize()
  assert.equal(s().batch, 5)
})

test('本輪人數：別台切換獎項時一併存了人數（例如作廢後只重抽 1 位）就照存檔的數字，沒附人數才自己算', () => {
  assert.equal(s().selectedPrizeId, 'a')
  s().applyRemote({ selectedPrizeId: 'c', batch: 1 })
  assert.equal(s().batch, 1, '切換與人數同一次讀到')
  s().applyRemote({ selectedPrizeId: 'b' })
  assert.equal(s().batch, 10, '沒有附人數：依該獎項計算')
  s().applyRemote({ selectedPrizeId: 'gone', batch: 7 })
  assert.equal(s().selectedPrizeId, 'a')
  assert.equal(s().batch, 1, '指定的獎項已不存在：存檔的人數不適用，依退回的獎項計算')
})

test('本輪人數：選中的獎項被刪除或從獎項表移除時，換到的獎項要重算人數（別台會照這個數字）', () => {
  load(s().flow, { selectedPrizeId: 'a' })
  assert.equal(s().batch, 1)
  assert.ok(s().removePrize('a').ok)
  assert.deepEqual([s().selectedPrizeId, s().batch], ['b', 10])

  s().setSelectedPrize('c')
  assert.equal(s().batch, 30)
  assert.ok(s().savePrizes(s().prizes.filter((p) => p.id !== 'c')).ok)
  assert.deepEqual([s().selectedPrizeId, s().batch], ['b', 10])
})

/* ---------------- 預設流程跟著獎項設定走 ---------------- */

test('新增獎項：排在由小獎到大獎的位置，不會排到特等獎後面', () => {
  const extra = s().addPrize()
  assert.deepEqual(ids(), [extra.id, 'c', 'b', 'a'])
  s().savePrizes([PRIZES[0], prize('x', '一等獎', 3), ...s().prizes.slice(1)])
  assert.deepEqual(ids(), [extra.id, 'c', 'b', 'x', 'a'], '清單中間的獎項排在對應的位置')
})

test('新增獎項：開場簡報留在最前面；流程已經開始時排在目前環節之後，一定輪得到', () => {
  s().setFlow({ ...s().flow, steps: [slides, ...s().flow.steps] })
  const first = s().addPrize()
  assert.deepEqual(ids(), ['slides', first.id, 'c', 'b', 'a'])
  s().activateFlowStep(s().flow.steps[3].id)
  const late = s().addPrize()
  assert.deepEqual(ids(), ['slides', first.id, 'c', 'b', late.id, 'a'])
  assert.equal(stepPrizeIds(s().flow.steps.find((x) => x.id === s().flow.activeStepId))[0], 'b', '目前環節不變')
})

test('主持人改成先抽大獎：新增的獎項順著那個方向接在後面', () => {
  s().setFlow({ ...s().flow, steps: [...s().flow.steps].reverse() })
  const extra = s().addPrize()
  assert.deepEqual(ids(), ['a', 'b', 'c', extra.id])
})

test('調整獎項順序：流程還照預設順序時跟著變；自己排過、已經輪到、中間插了簡報的不動', () => {
  s().movePrize('c', -1)
  assert.deepEqual(s().prizes.map((p) => p.id), ['a', 'c', 'b'])
  assert.deepEqual(ids(), ['b', 'c', 'a'])
  s().movePrize('c', 1)
  assert.deepEqual(ids(), ['c', 'b', 'a'], '移回來也跟著')

  const [c, b, a] = s().flow.steps
  s().setFlow({ ...s().flow, steps: [b, c, a] })
  s().movePrize('c', -1)
  assert.deepEqual(ids(), ['b', 'c', 'a'], '主持人自己排過')

  s().resetAll()
  load({ steps: [c, slides, b, a], prizesLoaded: true, activeStepId: null, slideIndex: 0 })
  s().movePrize('c', -1)
  assert.deepEqual(ids(), ['c', 'slides', 'b', 'a'], '中間插了簡報')

  load({ steps: [c, b, a], prizesLoaded: true, activeStepId: c.id, slideIndex: 0 })
  s().movePrize('c', -1)
  assert.deepEqual(ids(), ['c', 'b', 'a'], '已經輪到')
})

test('清空記錄、匯入備份後流程回到還沒開始：不停在結束頁，也不從中間的環節接下去', () => {
  const at = () => [s().flow.activeStepId, s().flow.slideIndex]
  load({ ...s().flow, steps: [slides, ...s().flow.steps] })
  const order = ids()
  const ending = s().flow.steps.at(-1)
  assert.equal(ending.kind, 'ending')
  s().activateFlowStep(ending.id)
  s().clearRecords()
  assert.deepEqual(at(), [null, 0], '停在結束頁時清空')
  assert.deepEqual(ids(), order, '流程的內容不變')

  s().activateFlowStep('deck', 2)
  const backup = JSON.parse(JSON.stringify(s().exportData()))
  assert.equal(backup.flow.activeStepId, 'deck')
  s().importBackup(backup)
  assert.deepEqual(at(), [null, 0], '備份當時停在簡報')
  assert.deepEqual(ids(), order)
})

test('匯入沒有流程的舊備份：照備份裡的獎項重新排，不留目前活動的環節', () => {
  s().importBackup({ people, prizes: [prize('n1', '頭獎', 1), prize('n2', '參加獎', 20)] })
  assert.deepEqual(ids(), ['n2', 'n1'])
})

test('獎項整批換掉：抽不了的空環節移除，簡報與還沒選獎項的環節留著', () => {
  const blank = { id: 'blank', kind: 'lottery', title: '', slideAssetIds: [], prizeId: null }
  const relay = { id: 'r', kind: 'relay', title: '', slideAssetIds: [], relay: { order: 'relay', zone: null, prizeIds: ['b'] } }
  load({ steps: [slides, ...s().flow.steps, relay, blank], prizesLoaded: true, activeStepId: null, slideIndex: 0 })
  s().applyRemote({ prizes: [PRIZES[0]] })
  assert.deepEqual(steps().map((x) => x.id), ['deck', 'prize-a', 'blank'])
})
