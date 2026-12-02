/** ローカル画像を media:// で参照する URL を作る */
export const mediaUrl = (filepath: string, size?: 'thumb'): string => {
  const normalized = encodeURI(filepath.replace(/\\/g, '/'))
  return `media://${normalized}${size ? `?size=${size}` : ''}`
}
