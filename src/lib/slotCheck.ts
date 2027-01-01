/**
 * 名額抽不抽得滿：分區互相重疊時，光看「每個獎項各自有幾個人能抽」看不出問題。
 *
 * 例：甲、乙兩人同時屬於 A、B 兩區，「A 區獎」「B 區獎」各 2 個名額、每人最多中 1 次。
 * 兩個獎項各自都有 2 個人能抽，但合起來只有 2 個人，一定有 2 個名額抽不出去。
 *
 * 這是一個最大流問題：獎項 →（有資格）→ 人，每個獎項最多流出它的名額、每個人最多流入「每人最多中獎次數」。
 * 資格完全相同的人併成一組，所以圖的大小只看獎項數與分區的組合數，和名單人數無關。
 */

import type { Person, Prize } from '../store/types'
import { NO_ZONE, zonesOf } from './zones.ts'

/** 今晚這個獎項會抽出幾個名額 */
export const slotsOf = (prize: Pick<Prize, 'total' | 'maxDraw'>) => Math.min(prize.total, prize.maxDraw)

export function canJoin(person: Person, prize: Pick<Prize, 'zones'>): boolean {
  if (!prize.zones?.length) return true
  const own = zonesOf(person)
  return prize.zones.some((zone) => (zone === NO_ZONE ? own.length === 0 : own.includes(zone)))
}

type Edge = { to: number; cap: number; rev: number }

function addEdge(graph: Edge[][], from: number, to: number, cap: number) {
  graph[from].push({ to, cap, rev: graph[to].length })
  graph[to].push({ to: from, cap: 0, rev: graph[from].length - 1 })
}

/** Dinic 最大流；圖很小（獎項數 + 資格組合數），不需要更快的做法 */
function maxFlow(graph: Edge[][], source: number, sink: number): number {
  let flow = 0
  for (;;) {
    const level = new Array<number>(graph.length).fill(-1)
    level[source] = 0
    const queue = [source]
    for (let head = 0; head < queue.length; head++) {
      for (const edge of graph[queue[head]]) {
        if (edge.cap > 0 && level[edge.to] < 0) {
          level[edge.to] = level[queue[head]] + 1
          queue.push(edge.to)
        }
      }
    }
    if (level[sink] < 0) return flow
    const next = new Array<number>(graph.length).fill(0)
    const push = (node: number, limit: number): number => {
      if (node === sink) return limit
      for (; next[node] < graph[node].length; next[node]++) {
        const edge = graph[node][next[node]]
        if (edge.cap <= 0 || level[edge.to] !== level[node] + 1) continue
        const sent = push(edge.to, Math.min(limit, edge.cap))
        if (sent > 0) {
          edge.cap -= sent
          graph[edge.to][edge.rev].cap += sent
          return sent
        }
      }
      return 0
    }
    for (let sent = push(source, Infinity); sent > 0; sent = push(source, Infinity)) flow += sent
  }
}

/**
 * 照開放分區與「每人最多中獎次數」，這些獎項合起來最多抽得出幾個名額。
 * 等於名額總數就是抽得滿；比較少的話，差額一定抽不出去（不管抽獎順序怎麼排）。
 */
export function fillableSlots(prizes: readonly Pick<Prize, 'total' | 'maxDraw' | 'zones'>[], people: readonly Person[], maxWins: number): number {
  if (!prizes.length || !people.length) return 0
  const perPerson = Math.max(1, Math.floor(maxWins) || 1)
  // 能抽的獎項完全一樣的人算同一組
  const groups = new Map<string, number>()
  for (const person of people) {
    const key = prizes.map((prize) => (canJoin(person, prize) ? '1' : '0')).join('')
    groups.set(key, (groups.get(key) ?? 0) + 1)
  }
  const keys = [...groups.keys()]
  const source = 0
  const sink = 1 + prizes.length + keys.length
  const graph: Edge[][] = Array.from({ length: sink + 1 }, () => [])
  prizes.forEach((prize, i) => addEdge(graph, source, 1 + i, Math.max(0, slotsOf(prize))))
  keys.forEach((key, g) => {
    const node = 1 + prizes.length + g
    addEdge(graph, node, sink, groups.get(key)! * perPerson)
    for (let i = 0; i < prizes.length; i++) if (key[i] === '1') addEdge(graph, 1 + i, node, Infinity)
  })
  return maxFlow(graph, source, sink)
}
