/** サムネイル生成。media:// の ?size=thumb が使う処理をそのまま関数にしたもの */

/** 生成するサムネイルの一辺 (px) */
export const THUMB_SIZE = 256

/** 画像を 256x256 の cover で JPEG に変換する */
export const createThumbnailBuffer = async (filePath: string): Promise<Buffer> => {
  const sharp = require('sharp')
  return sharp(filePath)
    .resize(THUMB_SIZE, THUMB_SIZE, { fit: 'cover', position: 'center' })
    .jpeg({ quality: 80 })
    .toBuffer()
}
