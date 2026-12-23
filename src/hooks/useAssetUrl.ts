import { useEffect, useState } from 'react'
import { resolveAssetUrl } from '../lib/assets'

/** 把 assetId 解析成可直接用於 <img>/background 的 URL */
export function useAssetUrl(id: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!id) {
      setUrl(null)
      return
    }
    let cancelled = false
    void resolveAssetUrl(id).then((resolved) => {
      if (!cancelled) setUrl(resolved)
    })
    // 注意：objectURL 由 assets 模組統一快取與回收，這裡不做 revoke，
    // 否則同一資源被多處引用時會被提前釋放。
    return () => {
      cancelled = true
    }
  }, [id])

  return url
}
