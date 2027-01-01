import { useState } from 'react'
import { isHostClient } from '../lib/api'
import { REPORT_PDF_URL, REPORT_XLSX_URL, downloadFile } from '../lib/exchangeApi'
import { flushPersistenceNow, useStorage } from '../lib/persist'
import { toast, toastError } from '../components/Toast'
import { RecordShareDialog } from './RecordShareDialog'

/**
 * 中獎名單的 PDF、Excel 與手機掃碼下載。檔案由本機服務從目前的記錄產生，
 * 抽完獎不用另外按「產生」；只在執行本程式的電腦上顯示。
 */
export function RecordDownloads() {
  const mode = useStorage((s) => s.mode)
  const [busy, setBusy] = useState<'pdf' | 'xlsx' | null>(null)
  const [sharing, setSharing] = useState(false)

  if (mode !== 'json' || !isHostClient()) return null

  const download = async (kind: 'pdf' | 'xlsx') => {
    setBusy(kind)
    try {
      // 剛抽出的得主可能還在等存檔：先存好，下載到的名單才不會少最後一輪
      await flushPersistenceNow()
      // 存檔失敗時資料檔還是舊的：照樣下載會拿到少了最後一輪的名單，還顯示成功
      const unsaved = useStorage.getState().error
      if (unsaved) {
        toastError(`剛抽出的結果還沒寫入資料檔（${unsaved}），名單可能不完整，先不下載。請稍後再試`)
        return
      }
      const res = await downloadFile(kind === 'pdf' ? REPORT_PDF_URL : REPORT_XLSX_URL, `中獎名單.${kind}`)
      if (res.ok) toast(`已下載 ${res.name}`)
      else toastError(res.reason)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <button type="button" className="btn btn-outline btn-sm" disabled={busy !== null} onClick={() => void download('pdf')}>
        {busy === 'pdf' ? '產生中…' : '↓ PDF'}
      </button>
      <button type="button" className="btn btn-outline btn-sm" disabled={busy !== null} onClick={() => void download('xlsx')}>
        {busy === 'xlsx' ? '產生中…' : '↓ Excel'}
      </button>
      <button type="button" className="btn btn-outline btn-sm" onClick={() => setSharing(true)}>
        手機掃碼下載
      </button>
      {sharing && <RecordShareDialog onClose={() => setSharing(false)} />}
    </>
  )
}
