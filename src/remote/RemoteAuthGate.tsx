import type { FormEvent } from 'react'

export type RemoteAuthState = 'checking' | 'authorized' | 'need-token' | 'disabled' | 'locked' | 'offline'

export function RemoteAuthGate({
  authState,
  authError,
  tokenInput,
  submitting,
  onTokenChange,
  onPair,
  onRetry,
}: {
  authState: Exclude<RemoteAuthState, 'authorized'>
  authError: string
  tokenInput: string
  submitting: boolean
  onTokenChange: (val: string) => void
  onPair: (e: FormEvent) => void
  onRetry: () => void
}) {
  return (
    <div className="remote-page">
      <div className="remote-auth-wrap">
        <div className="remote-auth-card">
          <div className="remote-brand-icon" style={{ fontSize: 30 }}>✦</div>
          <h1>星耀之夜 · 手機遙控器</h1>

          {authState === 'checking' && <p>正在連線投影電腦…</p>}

          {authState === 'offline' && (
            <>
              <p>未檢測到本地服務。請確認電腦端已啟動應用，且手機與電腦連線在同一個區域網路。</p>
              <button type="button" className="btn btn-primary" onClick={onRetry}>
                重新檢測
              </button>
            </>
          )}

          {authState === 'disabled' && (
            <>
              <div className="remote-error">{authError || '電腦端目前未開啟手機遙控。'}</div>
              <p>請在電腦管理後台的「手機遙控」中重新開啟，再點選下方重連。</p>
              <button type="button" className="btn btn-primary" onClick={onRetry}>
                重新連線
              </button>
            </>
          )}

          {authState === 'locked' && (
            <>
              <div className="remote-error">電腦端已鎖定由另一支手機操作。</div>
              <p>需要改用這支手機時，請在電腦管理後台的「手機遙控」解除鎖定，這裡會自動恢復連線。</p>
              <button type="button" className="btn btn-primary" onClick={onRetry}>
                重新連線
              </button>
            </>
          )}

          {authState === 'need-token' && (
            <form onSubmit={onPair} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p>請掃描電腦管理後台的 QR Code，或直接輸入電腦上顯示的 8 位配對碼。</p>
              {authError && <div className="remote-error">{authError}</div>}
              <input
                className="remote-token-input"
                value={tokenInput}
                onChange={(e) => onTokenChange(e.target.value.toUpperCase())}
                placeholder="輸入配對碼"
                autoComplete="off"
                autoCapitalize="characters"
                maxLength={12}
              />
              <button type="submit" className="btn btn-primary" style={{ minHeight: 48 }} disabled={submitting}>
                {submitting ? '驗證中…' : '配對並連線大螢幕'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
