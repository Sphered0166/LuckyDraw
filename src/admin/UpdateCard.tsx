import { useState } from 'react'
import { useUpdater, type UpdaterMode } from '../store/updater'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Section } from './ui'

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDateTime(ts: number | string | null): string {
  if (!ts) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('zh-TW', { hour12: false })
}

function modeLabel(mode: UpdaterMode): string {
  switch (mode) {
    case 'desktop':
      return '桌面版自動更新'
    case 'msix':
      return 'Microsoft Store 託管'
    case 'unpackaged':
      return '開發模式（只讀檢測）'
    default:
      return '網頁服務（只讀檢測）'
  }
}

/** 管理後台頂部溫和提示條（絕不出現在抽獎大螢幕） */
export function UpdateBanner({ onViewDetails }: { onViewDetails: () => void }) {
  const info = useUpdater((s) => s.info)
  const loading = useUpdater((s) => s.loading)
  const dismissed = useUpdater((s) => s.bannerDismissedVersion)
  const downloadUpdate = useUpdater((s) => s.downloadUpdate)
  const installUpdate = useUpdater((s) => s.installUpdate)
  const openReleases = useUpdater((s) => s.openReleases)
  const dismissBanner = useUpdater((s) => s.dismissBanner)
  const [askInstall, setAskInstall] = useState(false)

  if (!info) return null
  if (info.status !== 'available' && info.status !== 'downloading' && info.status !== 'downloaded') {
    return null
  }
  if (info.status !== 'downloading' && dismissed && dismissed === (info.latestVersion || '__current__')) {
    return null
  }

  const pct = Math.round(info.progress?.percent ?? 0)

  return (
    <>
      <div className={`update-banner update-banner-${info.status}`} role="status">
        <div className="update-banner-text">
          <span className="update-banner-icon">
            {info.status === 'downloaded' ? '✓' : info.status === 'downloading' ? '↓' : '✦'}
          </span>
          <div>
            {info.status === 'available' && (
              <>
                <strong>發現新版本 v{info.latestVersion}</strong>
                <span>（目前 v{info.currentVersion}）</span>
              </>
            )}
            {info.status === 'downloading' && (
              <>
                <strong>正在下載 v{info.latestVersion} · {pct}%</strong>
                {info.progress && info.progress.total > 0 && (
                  <span>
                    （{formatBytes(info.progress.transferred)} / {formatBytes(info.progress.total)}
                    {info.progress.bytesPerSecond > 0 ? ` · ${formatBytes(info.progress.bytesPerSecond)}/s` : ''}）
                  </span>
                )}
              </>
            )}
            {info.status === 'downloaded' && (
              <>
                <strong>新版本 v{info.latestVersion} 已下載完成</strong>
                <span>重啟後即可生效，也可等活動結束退出應用時自動安裝</span>
              </>
            )}
          </div>
        </div>

        <div className="row" style={{ gap: 8 }}>
          {info.status === 'available' && info.supported && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={loading}
              onClick={() => void downloadUpdate()}
            >
              ↓ 下載更新
            </button>
          )}
          {info.status === 'available' && !info.supported && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void openReleases()}
            >
              前往官網下載
            </button>
          )}
          {info.status === 'downloaded' && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={loading}
              onClick={() => setAskInstall(true)}
            >
              立即重啟並更新
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={onViewDetails}>
            檢視詳情
          </button>
          {info.status !== 'downloading' && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label="稍後提醒"
              onClick={dismissBanner}
            >
              ✕
            </button>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={askInstall}
        title="立即重啟並更新？"
        message={`將關閉目前抽獎大螢幕、管理後台及本應用開啟的 PPT，並啟動 v${info.latestVersion} 安裝程式完成升級。所有名單、獎項、設定與中獎記錄均會完整保留。`}
        confirmText="立即重啟並更新"
        onConfirm={() => {
          setAskInstall(false)
          void installUpdate()
        }}
        onCancel={() => setAskInstall(false)}
      />
    </>
  )
}

/** 概覽頁軟體更新卡片 */
export function UpdateCard() {
  const info = useUpdater((s) => s.info)
  const loading = useUpdater((s) => s.loading)
  const checkForUpdates = useUpdater((s) => s.checkForUpdates)
  const downloadUpdate = useUpdater((s) => s.downloadUpdate)
  const installUpdate = useUpdater((s) => s.installUpdate)
  const openReleases = useUpdater((s) => s.openReleases)
  const [askInstall, setAskInstall] = useState(false)

  if (!info || info.mode === 'disabled') return null

  const checking = info.status === 'checking' || loading
  const downloading = info.status === 'downloading'
  const pct = Math.max(0, Math.min(100, info.progress?.percent ?? 0))

  return (
    <div id="admin-update-card">
      <Section
        title="軟體更新"
        sub="AUTO UPDATE"
        actions={
          <>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void openReleases()}
            >
              ↗ 官網下載頁
            </button>
            {info.canCheck && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={checking || downloading}
                onClick={() => void checkForUpdates({ notify: true })}
              >
                {info.status === 'checking' ? '正在檢查…' : '↻ 檢查更新'}
              </button>
            )}
            {info.status === 'available' && info.supported && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={loading}
                onClick={() => void downloadUpdate()}
              >
                ↓ 下載 v{info.latestVersion}
              </button>
            )}
            {info.status === 'downloaded' && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={loading}
                onClick={() => setAskInstall(true)}
              >
                立即重啟並更新
              </button>
            )}
          </>
        }
      >
        <div className="update-meta">
          <span className="badge">目前版本 v{info.currentVersion}</span>
          <span className="badge badge-plain">{modeLabel(info.mode)}</span>
          {info.checkedAt && (
            <span className="update-meta-time">上次檢查：{formatDateTime(info.checkedAt)}</span>
          )}
        </div>

        {info.status === 'unsupported' && (
          <p className="update-desc">
            目前為 Microsoft Store（MSIX）商店版本，系統會透過 Microsoft Store 自動推送和安裝更新。
          </p>
        )}

        {info.status === 'idle' && (
          <p className="update-desc">
            {info.supported
              ? '桌面版已對接官網高速更新源（price.likeasuka.icu，預設僅提示不自動偷跑流量，防止影響現場大螢幕）。點選右上角「檢查更新」可立即核對最新版本。'
              : '目前執行在非桌面安裝檔模式，支援線上檢查官網最新版本；如需一鍵增量更新，請使用 Windows 安裝檔執行。'}
          </p>
        )}

        {info.status === 'checking' && (
          <p className="update-desc">正在連線官網更新伺服器檢查最新版本…</p>
        )}

        {info.status === 'not-available' && (
          <p className="update-desc" style={{ color: 'var(--gold)' }}>
            ✓ 目前 v{info.currentVersion} 已是最新版本。
          </p>
        )}

        {info.status === 'available' && (
          <div className="update-box">
            <div className="update-box-head">
              <strong>發現新版本 {info.releaseName || `v${info.latestVersion}`}</strong>
              {info.releaseDate && <span>發布於 {formatDateTime(info.releaseDate)}</span>}
            </div>
            {info.releaseNotes && <pre className="update-notes">{info.releaseNotes}</pre>}
            {!info.supported && (
              <p className="update-desc" style={{ marginTop: 10 }}>
                目前為非安裝檔環境，請點選右上角「官網下載頁」下載最新 Windows 安裝檔升級。
              </p>
            )}
          </div>
        )}

        {info.status === 'downloading' && (
          <div className="update-box">
            <div className="update-box-head">
              <strong>正在下載新版本 v{info.latestVersion}</strong>
              <span>
                {pct.toFixed(1)}%
                {info.progress && info.progress.total > 0
                  ? ` · ${formatBytes(info.progress.transferred)} / ${formatBytes(info.progress.total)}`
                  : ''}
                {info.progress && info.progress.bytesPerSecond > 0
                  ? ` · ${formatBytes(info.progress.bytesPerSecond)}/s`
                  : ''}
              </span>
            </div>
            <div className="update-progress-track" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
              <div className="update-progress-fill" style={{ width: `${pct}%` }} />
            </div>
            <p className="update-desc" style={{ marginTop: 8 }}>
              下載在後台進行，不影響管理後台和抽獎大螢幕的正常操作；下載完成後會自動驗證檔案完整性（SHA512）。
            </p>
          </div>
        )}

        {info.status === 'downloaded' && (
          <div className="update-box update-box-ready">
            <div className="update-box-head">
              <strong>✓ v{info.latestVersion} 已下載並驗證通過</strong>
              {info.willInstallOnQuit && <span>退出應用時也會自動安裝</span>}
            </div>
            {info.releaseNotes && <pre className="update-notes">{info.releaseNotes}</pre>}
            <p className="update-desc" style={{ marginTop: 10 }}>
              如果現場活動正在進行，可先繼續使用；等活動結束關閉軟體時會自動完成升級，或點選「立即重啟並更新」。全部使用者資料均會完整保留。
            </p>
          </div>
        )}

        {info.status === 'error' && (
          <div className="update-box update-box-error">
            <div className="update-box-head">
              <strong>更新檢查或下載未完成</strong>
            </div>
            <p className="update-desc" style={{ color: '#ffb5c0', marginTop: 4 }}>
              {info.error || '未能連線更新伺服器，請稍後重試。'}
            </p>
          </div>
        )}

        <ConfirmDialog
          open={askInstall}
          title="立即重啟並更新？"
          message={`將關閉目前抽獎大螢幕、管理後台及本應用開啟的 PPT，並啟動 v${info.latestVersion} 安裝程式完成升級。所有名單、獎項、設定與中獎記錄均會完整保留。`}
          confirmText="立即重啟並更新"
          onConfirm={() => {
            setAskInstall(false)
            void installUpdate()
          }}
          onCancel={() => setAskInstall(false)}
        />
      </Section>
    </div>
  )
}
