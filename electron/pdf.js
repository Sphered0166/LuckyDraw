/**
 * 把中獎名單的列印頁轉成 PDF：開一個看不見的視窗載入伺服器產生的頁面，用 Chromium 的列印功能輸出。
 * 字型用這台電腦的系統字型，不需要另外打包中文字型。
 *
 * 頁面內容含使用者輸入的姓名與獎項（伺服器已經跳脫），這個視窗另外關掉 script、
 * 不能開新視窗、不能跳到別的網址，用獨立的暫存工作階段，和管理後台的視窗互不相干。
 */

const FOOTER = '<div style="width:100%;font-size:8px;color:#666;text-align:center;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>'

/**
 * @param {{ BrowserWindow: typeof import('electron').BrowserWindow, getUrl: (shared: boolean) => string, timeoutMs?: number }} options
 *   getUrl：列印頁的網址（本機位址）；shared 是要給手機的版本（不含作廢的記錄）。伺服器還沒啟動時回傳空字串
 * @returns {(options?: { shared?: boolean }) => Promise<Buffer>}
 */
export function createPdfRenderer({ BrowserWindow, getUrl, timeoutMs = 20000 }) {
  return async function renderPdf({ shared = false } = {}) {
    const url = getUrl(shared)
    if (!url) throw new Error('服務尚未啟動，無法產生 PDF')
    const win = new BrowserWindow({
      show: false,
      width: 1000,
      height: 1400,
      webPreferences: {
        javascript: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: 'lucky-night-report-pdf',
      },
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event) => event.preventDefault())

    let timer
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('產生 PDF 逾時')), timeoutMs)
    })
    const work = (async () => {
      await win.loadURL(url)
      return win.webContents.printToPDF({
        pageSize: 'A4',
        printBackground: true,
        preferCSSPageSize: true,
        displayHeaderFooter: true,
        headerTemplate: '<span></span>',
        footerTemplate: FOOTER,
      })
    })()
    // 逾時後 work 可能才失敗（視窗已關）：接住，不要變成沒人處理的錯誤
    work.catch(() => {})
    try {
      return Buffer.from(await Promise.race([work, timeout]))
    } finally {
      clearTimeout(timer)
      if (!win.isDestroyed()) win.destroy()
    }
  }
}
