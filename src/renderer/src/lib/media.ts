/** ローカル画像を media:// で参照する URL を作る */
// # と ? は encodeURI では残り、URL のフラグメント / クエリ扱いになる。
// セグメントごとにエンコードし、ドライブのコロン (:\\ や C:) だけ戻す
export const mediaUrl = (filepath: string, size?: 'thumb'): string => {
  const normalized = filepath
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => encodeURIComponent(segment).replace(/%3A/gi, ':'))
    .join('/')
  return `media://${normalized}${size ? `?size=${size}` : ''}`
}
