import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { hydrate } from './lib/persist'

const container = document.getElementById('root')
if (!container) throw new Error('找不到 #root 掛載點')

/**
 * 先把資料裝好（data/*.json 優先，其次瀏覽器本地），再交給 React 渲染，
 * 免得首頁先閃一下示範名單再被真實資料覆蓋。
 *
 * 用 .finally 而不是頂層 await —— 預設建置目標是 es2020，不支援頂層 await。
 * 等待期間頁面顯示的是 index.html 裡的 .boot 佔位。
 */
void hydrate().finally(() => {
  createRoot(container).render(
    <HashRouter>
      <App />
    </HashRouter>,
  )
})
