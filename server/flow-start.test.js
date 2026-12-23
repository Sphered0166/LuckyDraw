import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('server restart returns to lottery while preserving the imported presentation', async () => {
  const originalDirectory = process.cwd()
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-flow-start-'))
  let server

  try {
    process.chdir(temporaryDirectory)
    const { ensureData, readAll, writeSections } = await import('./store.js')
    const { startServer } = await import('./index.js')
    ensureData()
    const flow = {
      decks: [{ id: 'deck', name: 'Annual', pages: ['slide.png'] }],
      steps: [{ id: 'ppt', kind: 'slides', title: '開場', slideAssetIds: ['slide.png'], startSlideIndex: 0 }],
      activeStepId: 'ppt',
      slideIndex: 0,
    }
    writeSections({ settings: { flow } })

    const started = await startServer({ port: 0, host: '127.0.0.1' })
    server = started.server
    const saved = readAll().settings.flow
    assert.equal(saved.activeStepId, null)
    assert.equal(saved.slideIndex, 0)
    assert.deepEqual(saved.steps, flow.steps)
    assert.deepEqual(saved.decks, flow.decks)
  } finally {
    await new Promise((resolve) => server?.close(resolve) ?? resolve())
    process.chdir(originalDirectory)
    const safeRoot = path.resolve(os.tmpdir()) + path.sep
    if (path.resolve(temporaryDirectory).startsWith(safeRoot)) {
      fs.rmSync(temporaryDirectory, { recursive: true, force: true })
    }
  }
})
