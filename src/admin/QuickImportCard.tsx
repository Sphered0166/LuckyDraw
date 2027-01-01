import { useRef, useState } from 'react'
import { useStore } from '../store/useStore'
import { useLive } from '../store/live'
import { resetRelaySessions } from '../store/relay'
import { reloadFromSource, useStorage } from '../lib/persist'
import { isHostClient } from '../lib/api'
import { QUICK_IMPORT_TEMPLATE_URL, downloadFile, parseQuickImportFile } from '../lib/exchangeApi'
import { describePlan, planQuickImport, type QuickImportPlan } from '../lib/quickImport'
import { uid } from '../lib/random'
import { listZones } from '../lib/zones'
import { toast, toastError } from '../components/Toast'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Section } from './ui'

/**
 * 快速匯入：一份 Excel 檔（工作表分成「獎項」「設定」與各個人員分區）一次設定好獎項、抽法、名單、分區與抽獎規則。
 * 新安裝的電腦匯入同一份檔案就能開始；檔案先交給本機服務讀成文字，看過摘要、確認後才套用。
 */
export function QuickImportCard() {
  const mode = useStorage((s) => s.mode)
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  /** 已讀出內容、等使用者確認的計畫，以及確認視窗的說明 */
  const [pending, setPending] = useState<{ plan: QuickImportPlan; message: string; file: string } | null>(null)

  if (mode !== 'json' || !isHostClient()) {
    return (
      <Section title="快速匯入" sub="EXCEL">
        <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', lineHeight: 1.9 }}>
          用一份 Excel 檔一次設定獎項、名單與分區。這個功能要在執行本程式的電腦上使用（桌面版，或啟動本機服務後用這台電腦的瀏覽器開啟）。
        </p>
      </Section>
    )
  }

  const downloadTemplate = async () => {
    const res = await downloadFile(QUICK_IMPORT_TEMPLATE_URL, '快速匯入範本.xlsx')
    if (res.ok) toast('已下載範本，填好後回到這裡匯入')
    else toastError(`範本下載失敗：${res.reason}`)
  }

  const readFile = async (file: File | undefined) => {
    if (!file || busy) return
    setBusy(true)
    try {
      const parsed = await parseQuickImportFile(file)
      if (!parsed.ok) {
        toastError(parsed.reason)
        return
      }
      // 先對齊資料檔：別台剛抽出的中獎記錄還沒同步過來時，不能當成沒有記錄
      await reloadFromSource()
      const s = useStore.getState()
      const result = planQuickImport(parsed.sheets, uid, { zones: listZones(s.people, s.prizes, s.roster.zones), maxWins: s.draw.maxWinsPerPerson })
      if (!result.ok) {
        toastError(result.reason)
        return
      }
      if (s.records.length || s.voided.length) {
        toastError('已經有中獎記錄（或作廢的記錄），不能匯入。請先到「中獎記錄」匯出名單，再清空記錄')
        return
      }
      setPending({ plan: result.plan, message: describePlan(result.plan, s), file: file.name })
    } finally {
      setBusy(false)
    }
  }

  const apply = async (plan: QuickImportPlan) => {
    setPending(null)
    setBusy(true)
    try {
      await reloadFromSource()
      const res = useStore.getState().quickImport(plan)
      if (!res.ok) {
        toastError(res.reason ?? '沒有匯入')
        return
      }
      useLive.getState().resetLive()
      // 接力抽獎的場次是照原本的名單與獎項排的，換了資料就不能接著用
      const { saved, reason } = await resetRelaySessions()
      if (!saved) {
        toastError(`已套用到這個視窗，但還沒寫入資料檔：${reason}。程式會繼續重試，成功前請不要關閉視窗；接力抽獎的進度還沒清除`)
        return
      }
      const parts = [plan.prizes && `${plan.summary.prizes} 個獎項`, plan.people && `${plan.summary.people} 人`].filter(Boolean)
      toast(`已匯入 ${parts.join('、')}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section
      title="快速匯入"
      sub="EXCEL"
      actions={
        <>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void downloadTemplate()}>
            ↓ 下載 Excel 範本
          </button>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? '讀取中…' : '↑ 選擇 Excel 檔匯入'}
          </button>
        </>
      }
    >
      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        aria-label="選擇快速匯入的 Excel 檔"
        style={{ display: 'none' }}
        onChange={(e) => {
          void readFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <p style={{ fontSize: 12.5, color: 'var(--muted-dim)', lineHeight: 1.9 }}>
        用一份 Excel 檔一次設定好<b>獎項、抽法、名單與分區</b>：「獎項」工作表填獎項與怎麼抽（一次抽完、分幾輪、接力抽獎），
        其他每個工作表是一個人員分區（工作表名稱就是分區名稱，同一個人可以出現在好幾個分區），不分區的人放在「名單」工作表。
        先下載範本，照裡面的說明填寫。
        <br />
        換一台電腦時，安裝程式後匯入同一份檔案就能開始。匯入前會先列出內容讓你確認；檔案裡沒有的部分（例如只填了名單）維持原樣，
        活動標題、背景、音樂與簡報不受影響。已經有中獎記錄時不能匯入。
      </p>

      <ConfirmDialog
        open={!!pending}
        danger
        title={pending ? `匯入「${pending.file}」？` : ''}
        message={pending?.message ?? ''}
        confirmText="確認匯入"
        onConfirm={() => pending && void apply(pending.plan)}
        onCancel={() => setPending(null)}
      />
    </Section>
  )
}
