import type { Image } from '../../../shared/types'

export interface ImagePage {
  images: Image[]
  total: number
}

/** `COUNT(*) OVER () as total` 付きの行から、一覧と総件数に分ける */
export const toImagePage = (rows: (Image & { total: number })[]): ImagePage => {
  if (rows.length === 0) return { images: [] as Image[], total: 0 }
  const total = rows[0].total
  const images = rows.map((row) => {
    const image = { ...row } as Image & { total?: number }
    delete image.total
    return image as Image
  })
  return { images, total }
}
