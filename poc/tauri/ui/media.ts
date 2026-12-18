/** Tauri のカスタムプロトコルは Windows では http://media.localhost/... になる */
export const mediaUrl = (filepath: string, size?: 'thumb'): string => {
  const normalized = filepath
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => encodeURIComponent(segment).replace(/%3A/gi, ':'))
    .join('/')
  const path = normalized.startsWith('/') ? normalized : `/${normalized}`
  return `http://media.localhost${path}${size ? `?size=${size}` : ''}`
}
