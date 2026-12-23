import { Link } from 'react-router-dom'

export default function LandingPage() {
  const origin = `${window.location.origin}${window.location.pathname}`

  return (
    <main className="landing-page">
      <div className="landing-glow" aria-hidden="true" />
      <div className="landing-shell">
        <div className="landing-mark" aria-hidden="true">✦</div>
        <p className="landing-eyebrow">LUCKY NIGHT · 年會抽獎系統</p>
        <h1>讓幸運，成為今晚的主角。</h1>
        <p className="landing-lead">一端掌控抽獎流程，一個畫面呈現高光時刻。</p>

        <div className="landing-choices">
          <Link to="/stage" className="landing-choice landing-choice-primary">
            <span className="landing-choice-icon" aria-hidden="true">✧</span>
            <span className="landing-choice-copy"><strong>進入抽獎大螢幕</strong><small>現場投影 · 全螢幕展示</small></span>
            <span className="landing-arrow" aria-hidden="true">↗</span>
          </Link>
          <Link to="/admin" className="landing-choice">
            <span className="landing-choice-icon" aria-hidden="true">◈</span>
            <span className="landing-choice-copy"><strong>進入管理後台</strong><small>名單、獎項與抽獎控制</small></span>
            <span className="landing-arrow" aria-hidden="true">↗</span>
          </Link>
        </div>

        <div className="landing-help">
          <span>現場使用提示</span>
          <p>將大螢幕和管理後台分別開啟在兩個視窗，後台操作會即時同步到大螢幕。</p>
          <div className="landing-urls">
            <span>大螢幕 <code>{origin}#/stage</code></span>
            <span>後台 <code>{origin}#/admin</code></span>
            <span>遙控 <code>{origin}#/remote</code></span>
          </div>
        </div>
      </div>
    </main>
  )
}
