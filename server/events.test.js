import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'

test('clearing records emits an SSE reset event', { timeout: 10000 }, async () => {
  const originalDirectory = process.cwd()
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-night-events-'))
  let server
  let stream

  try {
    process.chdir(temporaryDirectory)
    const { handleApi, setPresentationFocusHandler } = await import('./api.js')
    server = http.createServer((req, res) => { void handleApi(req, res) })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}`

    const controller = new AbortController()
    stream = controller
    const response = await fetch(`${base}/api/events`, { signal: controller.signal })
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /text\/event-stream/)
    const reader = response.body.getReader()
    await reader.read() // connected comment

    const patch = (records) => fetch(`${base}/api/state`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ records }),
    })
    assert.equal((await patch([{ id: 'fixture' }])).status, 200)
    assert.equal((await patch([])).status, 200)

    const event = new TextDecoder().decode((await reader.read()).value)
    assert.match(event, /event: records-cleared/)
    assert.match(event, /data: \{"rev":\d+\}/)

    const flowResponse = await fetch(`${base}/api/state`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: { flow: { steps: [], activeStepId: null, slideIndex: 0 } } }),
    })
    assert.equal(flowResponse.status, 200)
    const flowEvent = new TextDecoder().decode((await reader.read()).value)
    assert.match(flowEvent, /event: flow-changed/)

    const control = (body) => fetch(`${base}/api/presentation-control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    assert.equal((await control({ action: 'delete', assetId: 'missing.pptx' })).status, 400)
    assert.equal((await control({ action: 'start', assetId: 'missing.pptx' })).status, 404)
    const targets = []
    setPresentationFocusHandler((target) => targets.push(target))
    const display = (target) => fetch(`${base}/api/display-target`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target }),
    })
    assert.equal((await display('slides')).status, 200)
    assert.equal((await display('stage')).status, 200)
    assert.equal((await display('invalid')).status, 400)
    assert.deepEqual(targets, ['slides', 'stage'])
    const before = await (await fetch(`${base}/api/state`)).json()
    const setFlow = (flow) => fetch(`${base}/api/state`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: { flow } }),
    })
    await setFlow({ activeStepId: 'ppt', slideIndex: 0, steps: [{ id: 'ppt', kind: 'slides', title: 'PPT', slideAssetIds: ['1.png'] }] })
    await display('stage')
    const lotteryDisplay = await (await fetch(`${base}/api/state`)).json()
    assert.equal(lotteryDisplay.settings.flow.activeStepId, null)
    assert.equal(lotteryDisplay.settings.flow.steps.length, 1)
    assert.equal(lotteryDisplay.settings.batch, before.settings.batch)
    await setFlow({ activeStepId: 'lottery', slideIndex: 0, steps: [{ id: 'lottery', kind: 'lottery', title: 'Draw', slideAssetIds: [] }] })
    await display('stage')
    const plannedDraw = await (await fetch(`${base}/api/state`)).json()
    assert.equal(plannedDraw.settings.flow.activeStepId, 'lottery')
    setPresentationFocusHandler(null)
    controller.abort()
  } finally {
    stream?.abort()
    await new Promise((resolve) => server?.close(resolve) ?? resolve())
    process.chdir(originalDirectory)
    const safeRoot = path.resolve(os.tmpdir()) + path.sep
    const resolved = path.resolve(temporaryDirectory)
    if (resolved.startsWith(safeRoot)) fs.rmSync(resolved, { recursive: true, force: true })
  }
})
