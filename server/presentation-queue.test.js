import test from 'node:test'
import assert from 'node:assert/strict'
import { createPresentationQueue } from './presentation-queue.js'

test('31 simultaneous slide commands run in order without overlapping PowerPoint calls', async () => {
  const enqueue = createPresentationQueue()
  const visited = []
  let active = 0
  let maximum = 0
  await Promise.all(Array.from({ length: 31 }, (_, index) => enqueue(async () => {
    active++
    maximum = Math.max(maximum, active)
    await new Promise((resolve) => setImmediate(resolve))
    visited.push(index + 1)
    active--
  })))
  assert.equal(maximum, 1)
  assert.deepEqual(visited, Array.from({ length: 31 }, (_, index) => index + 1))
})

test('a failed PowerPoint call does not block the next cue', async () => {
  const enqueue = createPresentationQueue()
  const failed = enqueue(() => { throw new Error('PowerPoint busy') })
  const next = enqueue(() => 'resumed')
  await assert.rejects(failed, /PowerPoint busy/)
  assert.equal(await next, 'resumed')
})
