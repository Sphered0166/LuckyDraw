/**
 * 伺服器端 SSE 事件中心：向同機與區域網路線上用戶端廣播狀態變更、即時抽獎指令及遠端撤銷通知。
 */

/** @type {Set<{ res: import('node:http').ServerResponse, local: boolean, deviceId?: string }>} */
const eventClients = new Set()

export function attachEventStream(res, { local, deviceId }) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.write('retry: 1000\n: connected\n\n')
  const client = { res, local: Boolean(local), deviceId }
  eventClients.add(client)
  const heartbeat = setInterval(() => {
    if (!res.destroyed) res.write(': ping\n\n')
  }, 25000)
  res.on('close', () => {
    clearInterval(heartbeat)
    eventClients.delete(client)
  })
}

export function broadcastRaw(event, payload) {
  const message = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
  for (const client of eventClients) {
    try {
      client.res.write(message)
    } catch {
      eventClients.delete(client)
    }
  }
}

export function broadcastEvent(event, rev) {
  broadcastRaw(event, { rev })
}

/** 目前連線中的遠端裝置代號 */
export function onlineDeviceIds() {
  return new Set([...eventClients].map((client) => client.deviceId).filter(Boolean))
}

/** 中斷遠端裝置的事件連線；keepDeviceId 指定的那一台不受影響 */
export function revokeRemoteEventClients(reason, keepDeviceId) {
  const message = `event: remote-revoked\ndata: ${JSON.stringify({ reason })}\n\n`
  for (const client of [...eventClients]) {
    if (client.local || (keepDeviceId && client.deviceId === keepDeviceId)) continue
    try {
      client.res.write(message)
      client.res.end()
    } catch {
      /* 連線已關閉時忽略 */
    }
    eventClients.delete(client)
  }
}
