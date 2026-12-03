import { nativeImage } from 'electron'

/** OS のサムネイル生成に要求する一辺 (px) */
export const OS_THUMB_SIZE = 256

/** OS のサムネイルは眠いので、sharp のアンシャープで鮮鋭さを戻す */
export const OS_THUMB_SHARPEN_SIGMA = 0.8

/** サムネイル生成の方針。既定は高速生成 (OS のサムネイル生成) */
export type ThumbnailQuality = 'fast' | 'high'

let currentQuality: ThumbnailQuality = 'fast'

/** 現在のサムネイル生成の方針。設定 (settings:get / settings:set) で更新する */
export const getThumbnailQuality = (): ThumbnailQuality => currentQuality

export const setThumbnailQuality = (quality: ThumbnailQuality) => {
  currentQuality = quality === 'high' ? 'high' : 'fast'
}

/** OS のサムネイル API は Windows (WIC) と macOS (QuickLook) だけ */
const isOsThumbnailSupported = () => process.platform === 'win32' || process.platform === 'darwin'

/**
 * OS のサムネイル生成で 256px の JPEG を作る。使えないときは null を返し、
 * 呼び出し側が sharp (ワーカー) に任せる。
 *
 * 実測 (PNG 2〜3.6 MB, 7,433 枚のライブラリ): OS は 1 枚 5.2 ms、sharp は 12.5 ms。
 * OS の出力はそのままでは眠いので、アンシャープをかけて鮮鋭さを戻す (7.3 ms、
 * 鮮鋭さは sharp 以上)。生成は非同期でメインスレッドを止めない (遅延 0 ms)。
 * 拡大すると細部は sharp より眠いので、設定で high (sharp) に切り替えられる。
 */
export const createOsThumbnailBuffer = async (filePath: string): Promise<Buffer | null> => {
  if (!isOsThumbnailSupported()) return null

  try {
    const image = await nativeImage.createThumbnailFromPath(filePath, {
      width: OS_THUMB_SIZE,
      height: OS_THUMB_SIZE,
    })
    if (!image || image.isEmpty()) return null
    return await sharpenThumbnailBuffer(image.toJPEG(80))
  } catch {
    // 壊れた画像や OS が非対応の形式は sharp で試す
    return null
  }
}

/** OS の眠いサムネイルにアンシャープをかけて JPEG に戻す */
const sharpenThumbnailBuffer = async (jpeg: Buffer): Promise<Buffer> => {
  const sharp = require('sharp')
  return sharp(jpeg).sharpen({ sigma: OS_THUMB_SHARPEN_SIGMA }).jpeg({ quality: 80 }).toBuffer()
}
