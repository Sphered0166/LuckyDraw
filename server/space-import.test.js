/** 名單用空格間隔：拆欄位的規則，以及原本用逗號、Tab 的名單不能受影響 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { parsePeople, readRows } from '../src/lib/csv.ts'

const ALL = { id: true, dept: true }
const read = (raw, use = ALL) => readRows(raw, use).rows.map((r) => [r.name, r.dept, r.id])

test('姓名 部門 工號：半形、全形、連續多個空格都可以', () => {
  assert.deepEqual(read('王小明 研發部 001\n李小華　市場部　002\n  陳大同   業務部    E003  '), [
    ['王小明', '研發部', '001'], ['李小華', '市場部', '002'], ['陳大同', '業務部', 'E003'],
  ])
})

test('可以省略部門或工號；認得出工號就不會放進部門', () => {
  assert.deepEqual(read('王小明\n李小華 市場部\n陳大同 003'), [['王小明', '', ''], ['李小華', '市場部', ''], ['陳大同', '', '003']])
  assert.deepEqual(read('王小明 001', { id: true, dept: false }), [['王小明', '', '001']])
  assert.deepEqual(read('王小明 研發部', { id: false, dept: true }), [['王小明', '研發部', '']])
})

test('為了對齊而拉開的中文姓名、英文姓名不會被拆開', () => {
  assert.deepEqual(read('王 明 研發部 001\n王　小明 研發部\n歐 陽 明 市場部 002'), [
    ['王明', '研發部', '001'], ['王小明', '研發部', ''], ['歐陽明', '市場部', '002'],
  ])
  assert.deepEqual(read('John Smith\nJohn Smith 研發部 003\nAmy IT 004\nAmy HR\nKevin Sales 005'), [
    ['John Smith', '', ''], ['John Smith', '研發部', '003'], ['Amy', 'IT', '004'], ['Amy', 'HR', ''], ['Kevin', 'Sales', '005'],
  ])
  assert.deepEqual(read('"Mary Ann Lee" IT 001'), [['Mary Ann Lee', 'IT', '001']])
  assert.deepEqual(read('王小明 Human Resources 001'), [['王小明', 'Human Resources', '001']])
})

test('名單只有姓名時，同一行可以用空格隔開多人', () => {
  const only = { id: false, dept: false }
  const names = (raw) => read(raw, only).map((r) => r[0])
  assert.deepEqual(names('王小明 李小華　陳大同\n林美玲'), ['王小明', '李小華', '陳大同', '林美玲'])
  assert.deepEqual(names('王 明 李小華'), ['王明', '李小華'])
  assert.deepEqual(names('王 小 明'), ['王小明'])
  assert.deepEqual(names('John Smith'), ['John Smith'])
})

test('表頭也可以用空格間隔，順序任意，並讀入分區', () => {
  const raw = '工號 姓名 分區 部門\n001 王小明 資深、主管 研發部'
  const { rows, hasZone } = readRows(raw)
  assert.deepEqual(rows, [{ name: '王小明', dept: '研發部', id: '001', zones: ['資深', '主管'] }])
  assert.equal(hasZone, true)
  assert.deepEqual(read('姓名 部門 工號\n王 小明 研發部 001'), [['王小明', '研發部', '001']])
})

test('用逗號或 Tab 間隔的名單：欄位裡的空格照舊保留', () => {
  assert.deepEqual(read('John Smith,Human Resources,001\n王 小明，研發 一部，002\nAmy Lee\tIT Dept\t003'), [
    ['John Smith', 'Human Resources', '001'], ['王 小明', '研發 一部', '002'], ['Amy Lee', 'IT Dept', '003'],
  ])
  assert.deepEqual(read('姓名,部門,工號\nJohn Smith,,\n王小明,,001'), [['John Smith', '', ''], ['王小明', '', '001']])
})

test('和已在名單中的人比對時，空格與逗號的結果相同', () => {
  const existing = [{ id: '001', name: '王小明', dept: '研發部' }]
  for (const raw of ['王小明 研發部 001\n李小華 市場部 002', '王小明,研發部,001\n李小華,市場部,002']) {
    const result = parsePeople(raw, existing)
    assert.deepEqual([result.added, result.merged, result.people[0].name, result.people[0].dept], [1, 1, '李小華', '市場部'])
  }
})
