import { eventsUrl, isApiReady, isHostClient, postLiveMessage } from '../lib/api'

/**
 * 即時會話傳輸層：同機 BroadcastChannel（或 storage 退路）+ 跨裝置伺服器端 SSE/POST 混合通道，
 * 透過訊息 ID 自動去重，避免同機雙通道導致指令重複執行。
 */

export type LiveTransport<T> = {
  post: (msg: Record<string, unknown>) => void
  onMessage: (cb: (msg: T) => void) => () => void
  close: () => void
}

function createLocalTransport<T>(channelName: string): LiveTransport<T> {
  if (typeof BroadcastChannel !== 'undefined') {
    const bc = new BroadcastChannel(channelName)
    return {
      post: (msg) => {
        try {
          bc.postMessage(msg)
        } catch {
          /* 通道被關閉時忽略 */
        }
      },
      onMessage: (cb) => {
        const handler = (e: MessageEvent) => cb(e.data as T)
        bc.addEventListener('message', handler)
        return () => bc.removeEventListener('message', handler)
      },
      close: () => bc.close(),
    }
  }

  // 退路：用 localStorage 的 storage 事件在分頁之間傳話
  const key = `__${channelName}__bus`
  const listeners = new Set<(msg: T) => void>()
  const storageHandler = (e: StorageEvent) => {
    if (e.key !== key || !e.newValue) return
    try {
      const parsed = JSON.parse(e.newValue) as { m: T }
      listeners.forEach((cb) => cb(parsed.m))
    } catch {
      /* 忽略壞訊息 */
    }
  }
  window.addEventListener('storage', storageHandler)
  return {
    post: (msg) => {
      try {
        localStorage.setItem(key, JSON.stringify({ m: msg, nonce: Math.random() }))
      } catch {
        /* 忽略 */
      }
    },
    onMessage: (cb) => {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    close: () => window.removeEventListener('storage', storageHandler),
  }
}

export function createLiveTransport<T>(channelName: string, clientId: string): LiveTransport<T> {
  const local = createLocalTransport<T>(channelName)
  const listeners = new Set<(msg: T) => void>()
  const seen = new Set<string>()
  let midSeq = 0
  let source: EventSource | null = null

  const remember = (mid: string): boolean => {
    if (seen.has(mid)) return false
    seen.add(mid)
    if (seen.size > 400) {
      const first = seen.values().next().value
      if (first) seen.delete(first)
    }
    return true
  }

  const dispatch = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return
    const msg = raw as T & { _mid?: string; _host?: boolean }
    // 去重要連同「是不是電腦上的視窗發的」一起看：否則別的裝置搶先送一則同編號的訊息，就能讓真的那則被丟掉
    if (msg._mid && !remember(`${msg._host === true ? 'host' : 'remote'}|${msg._mid}`)) return
    listeners.forEach((cb) => cb(msg))
  }

  // _host：這則訊息是不是執行本程式的電腦上的視窗發的。
  // 經伺服器轉來的由伺服器標記；同一個瀏覽器的分頁直接互傳，和自己同一台
  const unsubLocal = local.onMessage((raw) => dispatch(raw && typeof raw === 'object' ? { ...raw, _host: isHostClient() } : raw))

  if (isApiReady() && typeof EventSource !== 'undefined') {
    source = new EventSource(eventsUrl())
    source.addEventListener('live', (e: MessageEvent) => {
      try {
        dispatch(JSON.parse(String(e.data || '')))
      } catch {
        /* 忽略壞訊息 */
      }
    })
    source.addEventListener('remote-revoked', (e: MessageEvent) => {
      try {
        const detail = JSON.parse(String(e.data || '{}'))
        window.dispatchEvent(new CustomEvent('lucky-night:remote-revoked', { detail }))
      } catch {
        window.dispatchEvent(new CustomEvent('lucky-night:remote-revoked', { detail: {} }))
      }
    })
    source.addEventListener('relay', (e: MessageEvent) => {
      try {
        window.dispatchEvent(new CustomEvent('lucky-night:relay', { detail: JSON.parse(String(e.data)) }))
      } catch {
        /* 忽略壞訊息 */
      }
    })
    // 大螢幕要聽的資料通知也從這一條轉發，不另外開連線：
    // 瀏覽器對同一台伺服器最多 6 條連線，長期占滿之後連存檔與開獎都送不出去
    for (const type of ['records-cleared', 'flow-changed']) {
      source.addEventListener(type, () => window.dispatchEvent(new CustomEvent(`lucky-night:${type}`)))
    }
    source.addEventListener('updater', (e: MessageEvent) => {
      try {
        const detail = JSON.parse(String(e.data || '{}'))
        window.dispatchEvent(new CustomEvent('lucky-night:updater', { detail }))
      } catch {
        /* 忽略壞訊息 */
      }
    })
  }

  return {
    post: (msg) => {
      const wrapped = { ...msg, _mid: `${clientId}:${++midSeq}` }
      local.post(wrapped)
      if (isApiReady()) void postLiveMessage(wrapped)
    },
    onMessage: (cb) => {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    close: () => {
      unsubLocal()
      local.close()
      source?.close()
      source = null
      listeners.clear()
      seen.clear()
    },
  }
}
