import { useMemo } from 'react'
import { encodeQr, qrSvgPath } from '../lib/qrcode'

export function QrCodeSvg({
  value,
  size = 188,
  label = '手機遙控 QR Code',
}: {
  value: string
  size?: number
  label?: string
}) {
  const svg = useMemo(() => {
    try {
      return qrSvgPath(encodeQr(value))
    } catch {
      return null
    }
  }, [value])

  if (!svg) return null
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${svg.viewBox} ${svg.viewBox}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <rect width={svg.viewBox} height={svg.viewBox} fill="#ffffff" />
      <path d={svg.d} fill="#140f24" />
    </svg>
  )
}
