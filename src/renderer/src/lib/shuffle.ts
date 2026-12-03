/** 0..length-1 を Fisher-Yates で並べ、startIndex を先頭に置く */
export const shuffledOrder = (length: number, startIndex: number): number[] => {
  const indices = Array.from({ length }, (_, i) => i)
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[indices[i], indices[j]] = [indices[j], indices[i]]
  }
  const pos = indices.indexOf(startIndex)
  if (pos > 0) {
    indices.splice(pos, 1)
    indices.unshift(startIndex)
  }
  return indices
}
