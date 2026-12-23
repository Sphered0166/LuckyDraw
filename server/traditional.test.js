import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeTextBuffer } from '../src/lib/encoding.ts'
import { isBoostEligiblePrize, isUniqueDeptPrize } from '../src/lib/draw.ts'

const bytes = (hex) => Uint8Array.from(Buffer.from(hex, 'hex')).buffer

test('台灣版 Excel 存的 Big5 名單可正確解碼', () => {
  // 「姓名,部門,工號\n陳志豪,業務部,001」的 CP950 位元組
  const out = decodeTextBuffer(bytes('a96da6572cb3a1aaf92ca475b8b90ab3afa7d3bba82cb77eb0c8b3a12c303031'))
  assert.equal(out.encoding, 'big5')
  assert.equal(out.text, '姓名,部門,工號\n陳志豪,業務部,001')
  assert.equal(out.broken, 0)
})

test('簡體 GBK 名單仍可正確解碼', () => {
  const out = decodeTextBuffer(bytes('d0d5c3fb2cb2bfc3c52cb9a4bac50ab3c2d6bec7bf2ccffacadbb2bf2c303031'))
  assert.equal(out.encoding, 'gb18030')
  assert.equal(out.text, '姓名,部门,工号\n陈志强,销售部,001')
})

test('獎項規則同時認得繁體與簡體獎項名稱', () => {
  const prizes = ['終極大獎', '终极大奖', '頭等獎', '头等奖', '二等獎', '二等奖'].map((name, i) => ({ id: `p${i}`, name }))
  for (const id of ['p0', 'p1', 'p2', 'p3']) assert.equal(isBoostEligiblePrize(prizes, id), false)
  for (const id of ['p4', 'p5']) {
    assert.equal(isBoostEligiblePrize(prizes, id), true)
    assert.equal(isUniqueDeptPrize(prizes, id), true)
  }
})
