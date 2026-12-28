/** 同一個獎項分幾輪抽、每種獎品分開抽，以及流程最後的抽獎結束頁 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test, { beforeEach } from 'node:test'
import { build } from 'esbuild'
import { findFlowStep } from './flow-steps.js'
import { takersOf } from './rules.js'

const src = (rel) => path.resolve(import.meta.dirname, '../src', rel).replaceAll('\\', '/')
const bundle = await build({
  stdin: {
    contents: ['store/useStore.ts', 'lib/flow.ts', 'lib/gifts.ts', 'lib/flowAdvance.ts', 'lib/confettiPlay.ts'].map((f) => `export * from '${src(f)}'`).join(';'),
    resolveDir: src(''), loader: 'ts',
  },
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const app = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)
const { useStore, drawPool, drawableCount, giftOnTurn, nextGifts, setDrawMethod, setRelayConfig, stepTitle } = app

const s = () => useStore.getState()
const people = Array.from({ length: 19 }, (_, i) => ({ id: `e${i}`, name: `員工${i}`, dept: '部門' }))
const mixed = { id: 'm', name: '同樂獎', gift: '綜合', total: 19, maxDraw: 19, giftItems: [{ id: 'A', name: '獎品A', qty: 4 }, { id: 'B', name: '獎品B', qty: 6 }, { id: 'C', name: '獎品C', qty: 9 }] }
const plain = (id, total, extra = {}) => ({ id, name: id, gift: '禮物', total, maxDraw: total, ...extra })
let round = 0
const newId = () => `n${++round}`

/** 照真正開獎的規則抽一輪；抽的是抽獎池最前面的幾位 */
function drawRound(prizeId, want = s().batch) {
  const prize = s().prizes.find((p) => p.id === prizeId)
  const n = Math.min(want, drawableCount(s(), prizeId))
  const gifts = nextGifts(prize, s().records, n)
  const id = `round-${++round}`
  const won = drawPool(s(), prize).slice(0, n).map((person, i) => ({ id: `${id}-${i}`, person, prizeId, prizeName: prize.name, ...gifts[i], round: id, time: '' }))
  s().pushRecords(won)
  return won
}
const load = (prizes, maxWinsPerPerson, extra = {}) => {
  s().resetAll()
  s().applyRemote({ people, prizes, records: [], selectedPrizeId: prizes[0].id, draw: { batchMax: 30, maxWinsPerPerson }, flow: { steps: [], activeStepId: null, slideIndex: 0 }, ...extra })
}
const eachGift = () => s().setFlow(setDrawMethod(s().flow, 'prize-m', 'each', newId))
beforeEach(() => load([mixed], 10))

test('每人可中多次時，同一個獎項分幾輪抽也不會抽到同一個人；別的獎項仍可再中', () => {
  load([mixed, plain('x', 5)], 10)
  s().setBatch(5)
  const winners = [...drawRound('m', 5), ...drawRound('m', 5), ...drawRound('m', 5), ...drawRound('m', 5)].map((r) => r.person.id)
  assert.equal(winners.length, 19)
  assert.equal(new Set(winners).size, 19)
  assert.equal(drawPool(s(), s().prizes[1]).length, 19)
})

test('能抽的人都拿過一次、獎品還有剩時才開始第二次；每人上限照樣有效', () => {
  load([plain('x', 45)], 2)
  assert.equal(drawRound('x', 12).length, 12)
  assert.equal(drawRound('x', 12).length, 7, '這一輪只抽還沒拿過的人，不拿已經中過的補滿')
  assert.equal(drawRound('x', 30).length, 19)
  assert.equal(drawPool(s(), s().prizes[0]).length, 0, '每人最多 2 次')
  load([plain('x', 45)], 1)
  drawRound('x', 30)
  assert.equal(drawPool(s(), s().prizes[0]).length, 0)
})

test('分區：只看能抽這個獎的人有沒有拿過', () => {
  const zoned = people.map((p, i) => ({ ...p, zones: [i < 3 ? '資深' : '新人'] }))
  load([plain('x', 6, { zones: ['資深'] })], 5, { people: zoned })
  drawRound('x', 3)
  assert.deepEqual(drawPool(s(), s().prizes[0]).map((p) => p.id), ['e0', 'e1', 'e2'], '資深的三位都拿過了，才輪第二次')
})

test('每種獎品分開抽：一輪一種，人數自動是那一種的份數，三輪抽完且不重複', () => {
  eachGift()
  const rounds = []
  while (drawableCount(s(), 'm') > 0) rounds.push(drawRound('m'))
  assert.deepEqual(rounds.map((r) => [r.length, ...new Set(r.map((x) => x.gift))]), [[4, '獎品A'], [6, '獎品B'], [9, '獎品C']])
  assert.equal(new Set(rounds.flat().map((r) => r.person.id)).size, 19)
  assert.equal(giftOnTurn(s(), 'm'), null)
})

test('每種獎品分開抽：手動加人數也不會抽到下一種；作廢後補抽原本那一種', () => {
  eachGift()
  s().setBatch(30)
  const first = drawRound('m')
  assert.equal(first.length, 4)
  assert.equal(s().batch, 6)
  assert.ok(s().voidRecords([first[0].id]).ok)
  assert.deepEqual([giftOnTurn(s(), 'm').name, giftOnTurn(s(), 'm').left], ['獎品A', 1])
  assert.deepEqual(drawRound('m', 6).map((r) => r.gift), ['獎品A'])
})

test('每種獎品分開抽：超過每輪上限的分幾輪；設定會存下來，改抽法時清掉', () => {
  load([mixed], 1, { draw: { batchMax: 5, maxWinsPerPerson: 1 } })
  eachGift()
  assert.deepEqual([4, 5, 1, 5, 4].map(() => drawRound('m').length), [4, 5, 1, 5, 4])
  s().applyRemote({ flow: JSON.parse(JSON.stringify(s().flow)) })
  assert.equal(s().flow.steps[0].eachGift, true)
  const relay = setDrawMethod(s().flow, 'prize-m', 'list', newId)
  assert.deepEqual([relay.steps[0].kind, relay.steps[0].eachGift], ['relay', undefined])
  assert.equal(setDrawMethod(relay, 'prize-m', 'each', newId).steps[0].eachGift, true)
  assert.equal(setDrawMethod(s().flow, 'prize-m', 'normal', newId).steps[0].eachGift, undefined)
  const two = setDrawMethod({ ...s().flow, steps: [{ ...s().flow.steps[0], kind: 'lottery' }] }, 'prize-m', 'list', newId)
  assert.equal(setRelayConfig(two, 'prize-m', { ...two.steps[0].relay }, newId).steps.length, 1)
})

test('抽獎結束頁：預設就有、固定在最後，刪掉不會自己回來，標題留白用預設文字', () => {
  const kinds = () => s().flow.steps.map((x) => x.kind)
  assert.deepEqual(kinds(), ['lottery', 'ending'])
  assert.equal(stepTitle(s().flow.steps[1], s().prizes), '抽獎圓滿結束')
  s().setFlow({ ...s().flow, steps: [...s().flow.steps, { id: 'late', kind: 'interlude', title: '過場', slideAssetIds: [], prizeId: null }] })
  assert.deepEqual(kinds(), ['lottery', 'interlude', 'ending'], '接在後面的環節排到它前面')
  s().addPrize()
  assert.equal(kinds().at(-1), 'ending')
  s().setFlow({ ...s().flow, steps: [app.endingStep(), ...s().flow.steps] })
  assert.equal(kinds().filter((k) => k === 'ending').length, 1, '不會有兩個')
  s().setFlow({ ...s().flow, steps: s().flow.steps.filter((x) => x.kind !== 'ending') })
  s().applyRemote({ flow: JSON.parse(JSON.stringify(s().flow)) })
  assert.ok(!kinds().includes('ending'))
})

test('全部抽完時，下一步是抽獎結束頁；進入結束頁不改動選中的獎項', () => {
  drawRound('m', 19)
  const advance = app.flowAdvance(s().flow, () => ({ used: 19, left: 0 }))
  assert.equal(advance.target.kind, 'ending')
  s().activateFlowStep('ending')
  assert.deepEqual([s().flow.activeStepId, s().selectedPrizeId], ['ending', 'm'])
  assert.equal(app.flowAdvance(s().flow, () => ({ used: 19, left: 0 })).target, null)
})

test('伺服器認得還沒存檔的結束頁；刪掉之後就不認', () => {
  assert.equal(findFlowStep({ steps: [], prizesLoaded: true }, [], 'ending').kind, 'ending')
  assert.equal(findFlowStep({ steps: [], endingLoaded: true }, [], 'ending'), null)
})

test('接力的獎品對象與一般抽獎相同：抽過同一個獎的人先不再抽，大家都抽過才輪第二次', () => {
  const prizes = [plain('x', 9), plain('y', 9)]
  const rec = (id, prizeId) => ({ person: { id }, prizeId })
  const three = people.slice(0, 3)
  const takers = takersOf({ records: [rec('e0', 'x'), rec('e1', 'x')] }, prizes, three)
  assert.deepEqual([[...takers.get('x')], [...takers.get('y')]], [['e2'], ['e0', 'e1', 'e2']])
  assert.equal(takersOf({ records: three.map((p) => rec(p.id, 'x')) }, prizes, three).get('x').size, 3)
})

test('彩帶速度與螢幕更新率無關：144Hz 與 60Hz 每秒走的步數相同，掉幀會補上', () => {
  const perSecond = (hz) => Array.from({ length: hz }, (_, i) => app.frameSteps(100 + ((i + 1) * 1000) / hz, 100 + (i * 1000) / hz)).reduce((a, b) => a + b, 0)
  assert.ok(Math.abs(perSecond(144) - 60) < 0.01)
  assert.ok(Math.abs(perSecond(60) - 60) < 0.01)
  assert.equal(app.frameSteps(9000, 100), 3)
  assert.equal(app.frameSteps(5, 0), 1)
})
