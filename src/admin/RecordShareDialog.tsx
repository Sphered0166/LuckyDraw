import { useEffect, useId, useState } from 'react'
import { fetchReportShare, updateReportShare, type ReportShare } from '../lib/exchangeApi'
import { QrCodeSvg } from '../components/QrCode'
import { toast, toastError } from '../components/Toast'

/**
 * 手機掃碼下載中獎名單：開啟後顯示 QR Code，同一個 Wi-Fi 上的手機掃了就能下載 PDF 與 Excel。
 * 預設關閉；分享碼和手機遙控的配對碼無關，拿到的人只能下載名單。
 */
export function RecordShareDialog({ onClose }: { onClose: () => void }) {
  const titleId = useId()
  const [info, setInfo] = useState<ReportShare | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [address, setAddress] = useState('')

  useEffect(() => {
    let alive = true
    void fetchReportShare().then((next) => {
      if (!alive) return
      setInfo(next)
      setFailed(!next)
    })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const change = async (input: { enabled?: boolean; reset?: boolean }, done: string) => {
    setBusy(true)
    const next = await updateReportShare(input)
    setBusy(false)
    if (!next) {
      toastError('設定沒有成功，請確認本機服務正常後再試一次')
      return
    }
    setInfo(next)
    toast(done)
  }

  const entry = info?.urls.find((item) => item.address === address) ?? info?.urls[0]
  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text)
    toast('已複製下載連結')
  }

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} style={{ width: 'min(560px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <h3 id={titleId}>手機掃碼下載中獎名單</h3>
        {failed ? (
          <p style={{ color: 'var(--danger-text)' }}>讀不到分享狀態，請確認本機服務正常後重新開啟這個視窗。</p>
        ) : !info ? (
          <p>讀取中…</p>
        ) : !info.lanListening ? (
          <p>目前服務只開放給這台電腦，手機連不進來。請使用桌面版，或用 npm run serve 啟動服務。</p>
        ) : !info.urls.length ? (
          <p>這台電腦沒有連上區域網路（Wi-Fi 或有線網路），手機沒辦法連過來。連上網路後重新開啟這個視窗。</p>
        ) : !info.enabled ? (
          <p>
            開啟後會顯示一個 QR Code。和這台電腦連同一個 Wi-Fi 的手機掃描後，可以下載中獎名單的
            {info.pdf ? ' PDF 與 Excel' : ' Excel（PDF 只有桌面版可以產生）'}，內容是所有抽獎時間與得主。
            {'\n\n'}
            名單會隨著抽獎自動更新，現在就可以開啟，抽完再請大家掃描。
            {'\n'}
            拿到 QR Code 的人只能下載名單，不能遙控抽獎；手機下載的名單不含已作廢的記錄。名單含姓名{'、'}部門與工號，請只給需要的人；關閉下載或關閉程式後，連結就失效。
          </p>
        ) : (
          <div className="remote-qr-box" style={{ marginTop: 6 }}>
            {entry && (
              <div className="remote-qr-frame">
                <QrCodeSvg value={entry.url} size={188} label="下載中獎名單的 QR Code" />
              </div>
            )}
            <div className="remote-qr-meta">
              <span className="badge">下載已開啟 · 目前 {info.winners} 位得主</span>
              {info.urls.length > 1 && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--muted)' }}>
                  本機網路卡
                  <select value={entry?.address ?? ''} onChange={(e) => setAddress(e.target.value)} style={{ maxWidth: 240 }}>
                    {info.urls.map((item) => (
                      <option key={item.address} value={item.address}>{item.address}（{item.name}）</option>
                    ))}
                  </select>
                </label>
              )}
              {entry && (
                <div>
                  <span className="code-line" style={{ wordBreak: 'break-all' }}>{entry.url}</span>
                  <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 6 }} onClick={() => copy(entry.url)}>
                    複製連結
                  </button>
                </div>
              )}
              <span style={{ fontSize: 12.5, color: 'var(--muted-dim)', lineHeight: 1.7 }}>
                手機要和這台電腦連同一個 Wi-Fi。名單會自動更新，重新整理下載頁就是最新的。
                {info.pdf ? '' : ' 這台電腦不是用桌面版開的，手機上只有 Excel 與線上名單。'}
              </span>
            </div>
          </div>
        )}
        <div className="dialog-actions">
          {info?.enabled && (
            <>
              <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void change({ reset: true }, '已換一組 QR Code，先前的連結失效')}>
                換一組 QR Code
              </button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void change({ enabled: false }, '已關閉名單下載')}>
                關閉下載
              </button>
            </>
          )}
          {info && !info.enabled && info.lanListening && info.urls.length > 0 && (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void change({ enabled: true }, '已開啟名單下載')}>
              開啟下載
            </button>
          )}
          <button type="button" className="btn btn-outline" onClick={onClose}>
            {info?.enabled ? '完成' : '取消'}
          </button>
        </div>
      </div>
    </div>
  )
}
