import { useEffect, useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { startPersistence } from './lib/persist'
import { reloadToLatest, watchBuild } from './lib/buildCheck'
import { ToastLayer } from './components/Toast'
import { ConfirmLayer } from './components/ConfirmDialog'
import { ClickConfetti } from './components/ClickConfetti'
import { ErrorBoundary } from './components/ErrorBoundary'
import LandingPage from './routes/LandingPage'
import StagePage from './routes/StagePage'
import PresentationPage from './routes/PresentationPage'
import AdminPage from './routes/AdminPage'
import RemotePage from './routes/RemotePage'

import './styles/base.css'
import './styles/stage.css'
import './styles/admin.css'
import './styles/landing.css'
import './styles/remote.css'
import './styles/relay.css'

export default function App() {
  // 掛載持久化：本地變更寫回 JSON 檔案，並與其他視窗 / 其他機器保持同步
  useEffect(() => startPersistence(), [])

  /*
    版本哨兵：SPA 開啟後不會自己重新載入，分頁可能一直跑著舊 JS。
    發現伺服器端已經發布新建置就提示重新整理 —— 否則「改了沒生效」的鍋
    會一直算在功能本身上（這個專案裡已經誤判過好幾次）。
  */
  const [outdated, setOutdated] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  useEffect(() => watchBuild({ onOutdated: () => setOutdated(true) }), [])

  return (
    <>
      {/* 只包住各頁面：頁面出錯時，資料存檔與通知仍照常運作 */}
      <ErrorBoundary>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/stage" element={<StagePage />} />
          <Route path="/presentation" element={<PresentationPage />} />
          <Route path="/remote" element={<RemotePage />} />
          <Route path="/admin" element={<Navigate to="/admin/overview" replace />} />
          <Route path="/admin/:section" element={<AdminPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </ErrorBoundary>

      {outdated && !dismissed && (
        <div className="build-notice" role="status">
          <span>頁面正在執行舊版本，重新整理後新改動才會生效</span>
          <button type="button" onClick={reloadToLatest}>
            立即重新整理
          </button>
          <button
            type="button"
            className="dismiss"
            onClick={() => setDismissed(true)}
            aria-label="稍後再說"
          >
            ✕
          </button>
        </div>
      )}

      <ClickConfetti />
      <ToastLayer />
      <ConfirmLayer />
    </>
  )
}
