import { useEffect, useState } from 'react'
import { ipc } from '../lib/ipc'

export interface ImageMetadataResult {
  text?: Record<string, string>
  width?: number
  height?: number
  format?: string
  size?: number
}

/** 画像のメタデータを遅延取得する */
export const useImageMetadata = (filepath: string | undefined, enabled = true) => {
  const [metadata, setMetadata] = useState<ImageMetadataResult | null>(null)

  useEffect(() => {
    if (!filepath || !enabled) return
    let cancelled = false

    // 前の画像の値を残すと別の画像の情報を表示してしまうので、毎回消す
    setMetadata(null)

    ipc.image
      .getMetadata(filepath)
      .then((meta) => {
        if (!cancelled) setMetadata(meta)
      })
      .catch((err) => {
        console.error('Failed to load metadata', err)
        if (!cancelled) setMetadata(null)
      })

    return () => {
      cancelled = true
    }
  }, [filepath, enabled])

  return metadata
}
