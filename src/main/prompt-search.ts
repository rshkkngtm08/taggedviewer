/**
 * 検索窓の入力を FTS5 の MATCH 式に変える。
 *
 * 語はダブルクォートで囲み、空白とカンマで区切った語を AND でつなぐ。
 * 記号だけの語は落とす (FTS の構文エラーを避ける)。
 */
export function buildFtsQuery(input: string): string | null {
  const tokens = input
    .split(/[\s,]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0)
    .filter((token) => /[\p{L}\p{N}]/u.test(token))

  if (tokens.length === 0) return null
  return tokens.map((token) => `"${token.replace(/"/g, '""')}"`).join(' AND ')
}
