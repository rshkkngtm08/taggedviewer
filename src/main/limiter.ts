/** 同時に走らせる処理の数を全体で制限する */
export function createLimiter(max: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let active = 0
  const waiting: (() => void)[] = []

  const wake = () => {
    const resolve = waiting.shift()
    if (resolve) resolve()
  }

  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve))
    active++
    try {
      return await fn()
    } finally {
      active--
      wake()
    }
  }
}
