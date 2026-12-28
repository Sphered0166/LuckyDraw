/**
 * 獎項設定頁的草稿：改到一半沒按「儲存獎項」就切到別頁時，修改不能無聲無息地消失。
 * 內容沒問題就自動儲存；有問題（例如名稱空白）就留著，回到這一頁可以繼續改。
 * 留著的只有自己改過的欄位：這段時間別處改過的內容（別的視窗、匯入備份）不能被蓋回去。
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test, { beforeEach } from 'node:test'
import { build } from 'esbuild'
import { baseOf, clearStash, dirtyIds, leaveWithDrafts, mergeDrafts, saveEffectOnly, stashedDrafts, toPrize } from '../src/lib/prizeDrafts.ts'

const out = await build({
  entryPoints: [path.resolve(import.meta.dirname, '../src/store/useStore.ts')],
  bundle: true, write: false, format: 'esm', platform: 'node',
})
const { useStore } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)
const s = () => useStore.getState()

const prizes = [
  { id: 'a', name: '頭獎', gift: '電視', total: 1, maxDraw: 1 },
  { id: 'b', name: '普獎', gift: '禮券', total: 10, maxDraw: 10, giftItems: [{ id: 'g1', name: '禮券', qty: 10 }] },
]
const drafts = (edit = {}) => prizes.map((p) => ({ ...p, usage: 0, ...(edit[p.id] ?? {}) }))
/** 離開頁面：base 是這些草稿從哪一版改起的，預設是一開始的獎項 */
const leave = (rows, base = baseOf(prizes)) => leaveWithDrafts(rows, base, s().prizes, s().savePrizes)
/** 回到頁面時畫面上的內容：最新的獎項，加上次留下來的修改 */
const comeBack = () => {
  const back = stashedDrafts(s().prizes)
  return { ...back, page: mergeDrafts(back.rows, s().prizes, baseOf(s().prizes)) }
}
const edit = (rows, id, patch) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r))

beforeEach(() => {
  clearStash()
  s().resetAll()
  s().applyRemote({ prizes, records: [], voided: [] })
})

test('草稿轉成獎項：去掉統計欄位與前後空白', () => {
  const [a, b] = drafts({ a: { name: ' 頭獎 ', gift: '電視 ', usage: 3 }, b: { giftItems: [{ id: 'g1', name: ' 禮券 ', qty: 10 }] } }).map(toPrize)
  assert.deepEqual(a, prizes[0])
  assert.deepEqual(b, prizes[1])
})

test('哪些獎項有還沒儲存的修改：只差在空白或已抽人數的不算', () => {
  assert.deepEqual(dirtyIds(drafts(), prizes), [])
  assert.deepEqual(dirtyIds(drafts({ a: { name: '頭獎 ', usage: 1 } }), prizes), [])
  assert.deepEqual(dirtyIds(drafts({ b: { total: 12, maxDraw: 12 } }), prizes), ['b'])
  assert.deepEqual(dirtyIds(drafts({ a: { name: '特獎' }, b: { gift: '紅包' } }), prizes), ['a', 'b'])
  assert.deepEqual(dirtyIds([...drafts(), { id: 'gone', name: 'x', gift: 'y', total: 1, maxDraw: 1, usage: 0 }], prizes), [], '別台已刪除的獎項不算')
})

test('獎項有更新時：自己改過的欄位留著，其他欄位跟著最新儲存的內容', () => {
  const rows = drafts({ a: { gift: '大電視' } })
  const saved = [{ ...prizes[0], total: 2, maxDraw: 2 }, { ...prizes[1], name: '參加獎' }, { id: 'n', name: '新獎', gift: '杯子', total: 5, maxDraw: 5 }]
  const merged = mergeDrafts(rows, saved, baseOf(prizes), { a: 1 })
  assert.deepEqual(merged.map(toPrize), [{ ...saved[0], gift: '大電視' }, saved[1], saved[2]], '別台改的數量、名稱與新增的獎項都在')
  assert.deepEqual(merged.map((r) => r.usage), [1, 0, 0])
  assert.deepEqual(dirtyIds(merged, saved), ['a'])

  assert.deepEqual(mergeDrafts(rows, [saved[1]], baseOf(prizes)).map((r) => r.id), ['b'], '別台刪掉的獎項不留')
  const same = [{ ...prizes[0], gift: '大電視' }, prizes[1]]
  assert.deepEqual(dirtyIds(mergeDrafts(rows, same, baseOf(prizes)), same), [], '別台剛好改成一樣的內容就不算未儲存')
})

test('離開頁面時沒有修改：什麼都不做', () => {
  let called = 0
  const res = leaveWithDrafts(drafts(), baseOf(prizes), s().prizes, () => { called += 1; return { ok: true } })
  assert.deepEqual([res.status, called], ['clean', 0])
  assert.deepEqual(stashedDrafts(s().prizes), { rows: [], dropped: 0 })
})

test('離開頁面時有修改且內容沒問題：自動儲存', () => {
  const res = leave(drafts({ a: { name: '特獎' }, b: { total: 12, maxDraw: 12, giftItems: undefined } }))
  assert.equal(res.status, 'saved')
  assert.deepEqual(s().prizes.map((p) => [p.name, p.total]), [['特獎', 1], ['普獎', 12]])
  assert.deepEqual(stashedDrafts(s().prizes), { rows: [], dropped: 0 })
})

test('離開頁面的同時別台改了同一個獎項的數量：只寫入自己改的欄位，不把舊數量寫回去', () => {
  const rows = drafts({ a: { gift: '大電視' } })
  assert.ok(s().savePrizes([{ ...prizes[0], total: 3, maxDraw: 3 }, prizes[1]]).ok) // 別台存的，這一頁還沒來得及更新畫面
  assert.equal(leave(rows).status, 'saved')
  assert.deepEqual(s().prizes.map((p) => [p.gift, p.total]), [['大電視', 3], ['禮券', 10]])
})

test('離開頁面時內容有問題：不儲存，只留下改過的那幾列，回來可以繼續改', () => {
  const res = leave(drafts({ a: { name: '   ' } }))
  assert.equal(res.status, 'kept')
  assert.match(res.reason, /名稱/)
  assert.deepEqual(s().prizes.map((p) => p.name), ['頭獎', '普獎'], '獎項沒有被改動')

  const back = comeBack()
  assert.deepEqual([back.rows.map((r) => r.id), back.dropped], [['a'], 0], '沒改過的普獎不留')
  assert.deepEqual(back.page.map((r) => r.name), ['   ', '普獎'])
  assert.deepEqual(dirtyIds(back.page, s().prizes), ['a'])

  // 修好之後再離開：儲存並清掉暫存
  assert.equal(leave(edit(back.page, 'a', { name: '特獎' }), baseOf(s().prizes)).status, 'saved')
  assert.deepEqual(s().prizes.map((p) => [p.name, p.gift]), [['特獎', '電視'], ['普獎', '禮券']])
  assert.deepEqual(stashedDrafts(s().prizes), { rows: [], dropped: 0 })
})

test('修改留著的期間別台改了另一個獎項：回來之後不會把別台的修改蓋回去', () => {
  assert.equal(leave(drafts({ a: { name: '  ' } })).status, 'kept')
  assert.ok(s().savePrizes([prizes[0], { ...prizes[1], gift: '紅包' }]).ok) // 別台改了普獎

  const back = comeBack()
  assert.deepEqual(back.rows.map((r) => r.id), ['a'])
  assert.deepEqual(dirtyIds(back.page, s().prizes), ['a'], '普獎顯示別台存的內容，不算未儲存')
  assert.equal(leave(edit(back.page, 'a', { name: '特獎' }), baseOf(s().prizes)).status, 'saved')
  assert.deepEqual(s().prizes.map((p) => [p.name, p.gift]), [['特獎', '電視'], ['普獎', '紅包']])
})

test('修改留著的期間匯入備份或恢復初始狀態，同一個獎項被換成別的內容：留著的修改放棄，不蓋掉新的', () => {
  assert.equal(leave(drafts({ a: { name: '  ' }, b: { gift: '紅包' } })).status, 'kept')
  s().applyRemote({ prizes: [{ ...prizes[0], name: '特等獎', gift: '汽車' }, prizes[1]] }) // 頭獎被換掉，普獎沒變

  const back = comeBack()
  assert.deepEqual([back.rows.map((r) => r.id), back.dropped], [['b'], 1], '頭獎的修改放棄，普獎的留著')
  assert.deepEqual(back.page.map((r) => [r.name, r.gift]), [['特等獎', '汽車'], ['普獎', '紅包']])

  s().applyRemote({ prizes: [prizes[1]] }) // 頭獎整個不見了
  assert.deepEqual(comeBack().page.map((r) => r.id), ['b'])
})

const effect = (patch = {}) => ({ videoEnabled: true, introMode: 'builtin', bgMode: 'builtin', theme: 'gold', introAssetId: null, introName: '', bgAssetId: null, bgName: '', muted: true, ...patch })

test('影片特效是即時儲存的：只存這一個獎項的特效，其他獎項改到一半的內容不會被一起存進去', () => {
  s().applyRemote({ prizes })
  const page = drafts({ b: { name: '' } }) // 普獎的名稱改到一半，還是空白
  const res = saveEffectOnly(s().prizes, 'a', effect({ theme: 'crimson' }), s().savePrizes)
  assert.deepEqual(res, { ok: true, drop: [] })
  assert.equal(s().prizes[0].effect.theme, 'crimson')
  assert.equal(s().prizes[1].name, '普獎', '沒按儲存的修改不會被帶進去')
  assert.equal(mergeDrafts(page, s().prizes, baseOf(prizes))[1].name, '', '畫面上改到一半的內容還在')
})

test('換影片或清除影片：新的設定存進去之後才刪舊檔', () => {
  s().applyRemote({ prizes: [{ ...prizes[0], effect: effect({ introMode: 'custom', introAssetId: 'old.mp4', introName: '舊.mp4', bgMode: 'custom', bgAssetId: 'loop.mp4' }) }, prizes[1]] })
  const swapped = saveEffectOnly(s().prizes, 'a', effect({ introMode: 'custom', introAssetId: 'new.mp4', introName: '新.mp4', bgMode: 'custom', bgAssetId: 'loop.mp4' }), s().savePrizes)
  assert.deepEqual(swapped, { ok: true, drop: ['old.mp4'] })
  const cleared = saveEffectOnly(s().prizes, 'a', effect(), s().savePrizes)
  assert.deepEqual([cleared.ok, [...cleared.drop].sort()], [true, ['loop.mp4', 'new.mp4']])
})

test('特效沒存成功：舊影片留著，剛上傳的那個檔案才是要清掉的', () => {
  s().applyRemote({ prizes: [{ ...prizes[0], effect: effect({ introMode: 'custom', introAssetId: 'old.mp4' }) }, prizes[1]] })
  const next = effect({ introMode: 'custom', introAssetId: 'new.mp4' })
  const failed = saveEffectOnly(s().prizes, 'a', next, () => ({ ok: false, reason: '存不進去' }))
  assert.deepEqual(failed, { ok: false, reason: '存不進去', drop: ['new.mp4'] })
  assert.equal(s().prizes[0].effect.introAssetId, 'old.mp4')
  // 獎項已經被別處刪掉
  const gone = saveEffectOnly(s().prizes, 'zzz', next, s().savePrizes)
  assert.deepEqual([gone.ok, gone.drop], [false, ['new.mp4']])
})

test('獎項可以上下移動；到頭就不動，沒排進流程的獎項不影響流程，改到一半的內容跟著走', () => {
  s().applyRemote({ prizes: [...prizes, { id: 'c', name: '加碼獎', gift: '紅包', total: 3, maxDraw: 3 }] })
  const steps = s().flow.steps.map((x) => x.id)
  assert.equal(s().movePrize('c', -1), true)
  assert.deepEqual(s().prizes.map((p) => p.id), ['a', 'c', 'b'])
  assert.equal(s().movePrize('a', -1), false, '已經在最上面')
  assert.equal(s().movePrize('b', 1), false, '已經在最下面')
  assert.equal(s().movePrize('nobody', 1), false)
  assert.deepEqual(s().flow.steps.map((x) => x.id), steps)

  const before = s().prizes
  const page = mergeDrafts([], before, baseOf(before)).map((d) => (d.id === 'b' ? { ...d, gift: '改到一半' } : d))
  s().movePrize('b', -1)
  const after = mergeDrafts(page, s().prizes, baseOf(before))
  assert.deepEqual(after.map((d) => [d.id, d.gift]), [['a', '電視'], ['b', '改到一半'], ['c', '紅包']])
})

test('影片上傳要一段時間，期間改了別的特效設定：上傳完只補上自己那一格，不會把舊設定寫回去', () => {
  s().applyRemote({ prizes: [{ ...prizes[0], effect: effect({ bgMode: 'custom', bgAssetId: 'loop.mp4', bgName: '背景.mp4' }) }, prizes[1]] })
  const whenUploadStarted = s().prizes[0].effect
  // 上傳片頭的期間，清掉了自訂背景、換了配色
  assert.deepEqual(saveEffectOnly(s().prizes, 'a', (saved) => ({ ...saved.effect, bgMode: 'builtin', bgAssetId: null, bgName: '', theme: 'crimson' }), s().savePrizes).drop, ['loop.mp4'])
  // 片頭上傳完成：照「現在」儲存的特效補上片頭
  const done = saveEffectOnly(s().prizes, 'a', (saved) => ({ ...saved.effect, introMode: 'custom', introAssetId: 'intro.mp4', introName: '片頭.mp4' }), s().savePrizes)
  assert.deepEqual(done, { ok: true, drop: [] })
  const now = s().prizes[0].effect
  assert.deepEqual([now.introAssetId, now.bgAssetId, now.theme], ['intro.mp4', null, 'crimson'])
  assert.equal(whenUploadStarted.bgAssetId, 'loop.mp4', '（上傳開始時畫面上還是舊的背景）')
})
