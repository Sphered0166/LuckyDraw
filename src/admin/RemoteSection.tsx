import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLive } from '../store/live'
import { useStorage } from '../lib/persist'
import { fetchRemoteInfo, updateRemoteConfig, type RemoteInfo } from '../lib/api'
import { QrCodeSvg } from '../components/QrCode'
import { toast, toastError } from '../components/Toast'
import { Section } from './ui'

function formatToken(token: string): string {
  const clean = token.replace(/[^A-Z0-9]/gi, '').toUpperCase()
  return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean
}

export function RemoteSection() {
  const storageMode = useStorage((s) => s.mode)
  const peers = useLive((s) => s.peers)
  const [info, setInfo] = useState<RemoteInfo | null>(null)
  const [selectedIp, setSelectedIp] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  const stageOnline = peers.some((p) => p.role === 'stage')
  const remoteCount = peers.filter((p) => p.role === 'remote').length

  const loadInfo = useCallback(async () => {
    setLoading(true)
    const data = await fetchRemoteInfo()
    setInfo(data)
    if (data?.addresses.length) {
      setSelectedIp((prev) =>
        data.addresses.some((a) => a.address === prev) ? prev : data.addresses[0].address,
      )
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    if (storageMode === 'json') void loadInfo()
    else setLoading(false)
  }, [storageMode, loadInfo])

  const selectedEntry = info?.addresses.find((a) => a.address === selectedIp) ?? info?.addresses[0] ?? null
  const qrUrl = selectedEntry?.url || ''

  // 手機隨時會連上或離線，定期更新裝置清單。操作前發出的舊回應要丟掉，避免蓋掉剛改好的狀態
  const actionSeq = useRef(0)
  useEffect(() => {
    if (storageMode !== 'json') return
    const timer = setInterval(() => {
      if (document.hidden) return
      const seq = actionSeq.current
      void fetchRemoteInfo().then((data) => {
        if (data && seq === actionSeq.current) setInfo(data)
      })
    }, 3000)
    return () => clearInterval(timer)
  }, [storageMode])

  const applyConfig = async (patch: Parameters<typeof updateRemoteConfig>[0]) => {
    actionSeq.current += 1
    setBusy(true)
    const updated = await updateRemoteConfig(patch)
    actionSeq.current += 1
    setBusy(false)
    if (updated) setInfo(updated)
    return updated
  }

  const devices = info?.devices ?? []
  const lockedDevice = devices.find((d) => d.locked)

  const handleLock = async (id: string | null) => {
    if (busy) return
    const updated = await applyConfig({ lockDevice: id })
    if (!updated) toastError(id ? '鎖定失敗，請確認這支手機仍在連線中' : '解除鎖定失敗，請稍後再試')
    else toast(id ? `已鎖定，只有「${id}」這支手機可以操作` : '已解除鎖定，有配對碼的手機都可以操作')
  }

  const handleToggleEnabled = async () => {
    if (!info || busy) return
    const updated = await applyConfig({ enabled: !info.enabled })
    if (!updated) {
      toastError('切換手機遙控狀態失敗（僅電腦本機可操作）')
      return
    }
    toast(updated.enabled ? '已開啟手機遙控' : '已暫停手機遙控，所有已連手機已斷開')
  }

  const handleRotateToken = async () => {
    if (!info || busy) return
    const updated = await applyConfig({ resetToken: true })
    if (!updated) {
      toastError('重設配對碼失敗（僅電腦本機可操作）')
      return
    }
    toast('已生成新配對碼，舊手機需要重新掃碼')
  }

  const copyText = (text: string, label: string) => {
    void navigator.clipboard?.writeText(text)
    toast(`已複製${label}`)
  }

  if (storageMode !== 'json') {
    return (
      <Section title="手機遙控大螢幕" sub="MOBILE REMOTE">
        <p style={{ fontSize: 13.5, color: 'var(--muted)', lineHeight: 1.8 }}>
          目前頁面以純瀏覽器離線模式執行，未連線本地服務。請使用桌面版應用，或在電腦上執行
          <span className="code-line">npm run serve</span> 啟動本地服務後再使用手機遙控。
        </p>
      </Section>
    )
  }

  return (
    <>
      <Section
        title="手機掃碼遙控大螢幕"
        sub="MOBILE REMOTE"
        actions={
          <>
            <button type="button" className="btn btn-outline btn-sm" disabled={loading || busy} onClick={() => void loadInfo()}>
              ↻ 重新整理網路卡
            </button>
            <button type="button" className="btn btn-outline btn-sm" disabled={!info || busy} onClick={() => void handleRotateToken()}>
              ⟳ 重設配對碼
            </button>
            <button
              type="button"
              className={`btn btn-sm ${info?.enabled ? 'btn-danger' : 'btn-primary'}`}
              disabled={!info || busy}
              onClick={() => void handleToggleEnabled()}
            >
              {info?.enabled ? '暫停手機遙控' : '開啟手機遙控'}
            </button>
          </>
        }
      >
        <div className="row" style={{ marginBottom: 16 }}>
          <span className={`badge ${info?.enabled ? '' : 'badge-plain'}`}>
            {info?.enabled ? '手機遙控已開啟' : '手機遙控已暫停'}
          </span>
          <span className={`badge ${remoteCount > 0 ? '' : 'badge-plain'}`}>
            已連手機：{remoteCount} 台
          </span>
          <span className={`badge ${lockedDevice ? '' : 'badge-plain'}`}>
            {lockedDevice ? `已鎖定：${lockedDevice.id}` : '未鎖定手機'}
          </span>
          <span className={`badge ${stageOnline ? '' : 'badge-plain'}`}>
            大螢幕狀態：{stageOnline ? '已連線' : '未連線'}
          </span>
        </div>

        {loading ? (
          <p style={{ color: 'var(--muted)' }}>正在取得本機區域網路位址…</p>
        ) : !info ? (
          <p style={{ color: 'var(--danger-text)' }}>無法取得遙控資訊，請檢查本地服務是否正常執行。</p>
        ) : !info.lanListening ? (
          <p style={{ color: 'var(--muted)', lineHeight: 1.8 }}>
            目前服務僅監聽在本機迴環位址（<code>{info.host}</code>），區域網路手機無法連線。
            請使用最新版桌面版，或執行 <span className="code-line">npm run serve</span> / <span className="code-line">npm run dev</span> 啟動。
          </p>
        ) : !info.enabled ? (
          <p style={{ color: 'var(--muted)', lineHeight: 1.8 }}>
            手機遙控已暫停，區域網路裝置暫時無法存取控制介面。點選右上角「開啟手機遙控」即可恢復。
          </p>
        ) : (
          <div className="remote-qr-box">
            {qrUrl && (
              <div className="remote-qr-frame">
                <QrCodeSvg value={qrUrl} size={196} />
              </div>
            )}

            <div className="remote-qr-meta">
              {info.addresses.length > 1 && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--muted)' }}>
                  本機網路卡
                  <select
                    value={selectedEntry?.address ?? ''}
                    onChange={(e) => setSelectedIp(e.target.value)}
                    style={{ maxWidth: 280 }}
                  >
                    {info.addresses.map((item) => (
                      <option key={item.address} value={item.address}>
                        {item.address}（{item.name}）
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div>
                <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 6 }}>本次配對碼（防誤觸）</div>
                <div className="row">
                  <span className="remote-code-badge">{formatToken(info.token)}</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => copyText(info.token, '配對碼')}>
                    複製配對碼
                  </button>
                </div>
              </div>

              {selectedEntry ? (
                <div>
                  <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 6 }}>手機直連位址（含配對碼）</div>
                  <div className="row">
                    <span className="code-line" style={{ wordBreak: 'break-all' }}>{selectedEntry.url}</span>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => copyText(selectedEntry.url, '遙控連結')}>
                      複製連結
                    </button>
                  </div>
                </div>
              ) : (
                <p style={{ color: 'var(--danger-text)', fontSize: 13 }}>
                  未檢測到區域網路 IPv4 位址，請先將電腦連線到 Wi-Fi 或路由器區域網路，再點選「重新整理網路卡」。
                </p>
              )}

              <div className="row" style={{ marginTop: 4 }}>
                <Link className="btn btn-outline btn-sm" to="/remote" target="_blank" rel="noreferrer">
                  本機預覽遙控頁 ↗
                </Link>
              </div>
            </div>
          </div>
        )}
      </Section>

      {info?.devices && (
        <Section
          title="鎖定單一手機"
          sub="DEVICE LOCK"
          actions={
            lockedDevice && (
              <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => void handleLock(null)}>
                解除鎖定
              </button>
            )
          }
        >
          <p className="gift-note" style={{ marginBottom: 12 }}>
            {lockedDevice
              ? `目前只有「${lockedDevice.id}」可以操作，其他裝置即使有配對碼也會被擋下。這台電腦不受影響。`
              : '目前所有持有配對碼的裝置都可以操作。鎖定後只剩指定的那一支，其他裝置會立即中斷。手機畫面左上角會顯示相同的 4 碼代號，可用來核對。'}
          </p>
          {devices.length === 0 ? (
            <p className="empty">還沒有手機連線，請先用手機掃描上方 QR Code。</p>
          ) : (
            <div className="device-list">
              {devices.map((d) => (
                <div className={`device-row${d.locked ? ' locked' : ''}`} key={d.id}>
                  <span className="remote-code-badge">{d.id}</span>
                  <span>
                    {d.label}
                    <small>{d.ip}{d.online ? '' : ' · 目前離線，重新連上後可繼續操作'}</small>
                  </span>
                  {d.locked ? (
                    <span className="badge">鎖定中</span>
                  ) : (
                    <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void handleLock(d.id)}>
                      鎖定這支
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      <Section title="手機可控制的內容" sub="CAPABILITIES">
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, color: 'var(--muted)', lineHeight: 2 }}>
          <li><strong style={{ color: 'var(--text)' }}>流程與 PPT 播放控制</strong>：上一環節 / 下一環節、PPT 動畫逐步播放與翻頁、指定頁碼直跳、任意流程環節一鍵投放、返回抽獎大螢幕。</li>
          <li><strong style={{ color: 'var(--text)' }}>抽獎即時控制</strong>：開始抽獎、停止並揭曉（大螢幕同步滾動、灑金並播放中獎音效）、切換獎項、增減本輪抽取人數。</li>
          <li><strong style={{ color: 'var(--text)' }}>大螢幕快捷操作</strong>：背景音樂播放/暫停、大螢幕全螢幕切換、清空揭曉回到待機。</li>
          <li><strong style={{ color: 'var(--text)' }}>現場網路提示</strong>：手機和投影電腦需連線同一 Wi-Fi / 區域網路；Windows 首次彈出防火牆提示時請勾選允許存取（連接埠 {info?.port || 5273}）。如果換了 Wi-Fi，點「重新整理網路卡」即可更新 QR Code。</li>
        </ul>
      </Section>
    </>
  )
}
