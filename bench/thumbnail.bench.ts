// @vitest-environment node
import { it } from 'vitest'
import sharp from 'sharp'
import { join } from 'path'
import { mkdtempSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { createThumbnailBuffer } from '../src/main/thumbnail'

// 実写真に近づけるため、一様な色ではなくノイズを入れる (JPEG のデコードと縮小が軽くなりすぎない)
const noise = (width: number, height: number): Buffer => {
  const buffer = Buffer.allocUnsafe(width * height * 3)
  let seed = 12345
  for (let i = 0; i < buffer.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    buffer[i] = seed % 256
  }
  return buffer
}

interface Sample {
  label: string
  path: string
  sizeKb: number
}

const REPEATS = 3

const median = async (fn: () => Promise<unknown>) => {
  const samples: number[] = []
  for (let i = 0; i < REPEATS; i++) {
    const start = performance.now()
    await fn()
    samples.push(performance.now() - start)
  }
  samples.sort((a, b) => a - b)
  return samples[Math.floor(samples.length / 2)]
}

it('measures thumbnail generation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tv-bench-thumb-'))

  try {
    const samples: Sample[] = []

    const pngPath = join(dir, 'png-1200x900.png')
    await sharp(noise(1200, 900), { raw: { width: 1200, height: 900, channels: 3 } })
      .png()
      .toFile(pngPath)
    samples.push({ label: 'PNG 1200x900', path: pngPath, sizeKb: 0 })

    const jpegPath = join(dir, 'jpeg-4000x3000.jpg')
    await sharp(noise(4000, 3000), { raw: { width: 4000, height: 3000, channels: 3 } })
      .jpeg({ quality: 90 })
      .toFile(jpegPath)
    samples.push({ label: 'JPEG 4000x3000', path: jpegPath, sizeKb: 0 })

    for (const sample of samples) {
      sample.sizeKb = Math.round(statSync(sample.path).size / 1024)
    }

    const rows: string[] = []
    for (const sample of samples) {
      const ms = await median(() => createThumbnailBuffer(sample.path))
      rows.push(
        `| ${sample.label} (${sample.sizeKb.toLocaleString('en-US')} KB) | ${ms.toFixed(1)} ms | ${(ms * 100).toFixed(0)} ms |`
      )
    }

    console.log('\n| 元画像 | 1 枚 | 100 枚換算 |')
    console.log('| :--- | ---: | ---: |')
    for (const row of rows) console.log(row)

    // スクロールで 1 画面分 (24 枚) をまとめて要求したときの挙動を見る
    const burst = 8
    const parallelStart = performance.now()
    await Promise.all(Array.from({ length: burst }, () => createThumbnailBuffer(samples[0].path)))
    const parallelMs = performance.now() - parallelStart
    const cores = (await import('os')).cpus().length
    console.log(
      `\n- ${burst} 枚を並列: ${parallelMs.toFixed(0)} ms (${(parallelMs / burst).toFixed(1)} ms/枚)、CPU ${cores} スレッド`
    )
    console.log('')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 600_000)
