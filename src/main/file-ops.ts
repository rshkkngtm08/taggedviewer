/**
 * 選択画像のコピー / 移動。
 *
 * 移動先に同名ファイルがあるときは連番を付けて上書きしない。
 * 別ボリュームへの移動は rename が EXDEV で失敗するので、コピーしてから削除する。
 */
import { constants } from 'fs'
import { access, copyFile, mkdir, rename, unlink } from 'fs/promises'
import { basename, extname, join } from 'path'
import { createLimiter } from './limiter'

export interface FileOpOutcome {
  copied: number
  moved: number
  failed: number
  /** 途中で止めた (残りは処理していない) */
  canceled: boolean
  /** 移動で元の場所から消えたファイル (DB から消す対象) */
  movedFrom: string[]
  errors: string[]
}

export interface FileOpOptions {
  /** 同時に動かすファイル数 (既定 4) */
  concurrency?: number
  onProgress?: (done: number, total: number) => void
  shouldStop?: () => boolean
}

const exists = async (path: string) => {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/** 上書きしない移動先パスを作る (`a.png` → `a (1).png`) */
export const uniqueTargetPath = async (targetDir: string, filepath: string): Promise<string> => {
  const name = basename(filepath)
  const direct = join(targetDir, name)
  if (!(await exists(direct))) return direct

  const ext = extname(name)
  const stem = basename(name, ext)
  for (let index = 1; ; index++) {
    const candidate = join(targetDir, `${stem} (${index})${ext}`)
    if (!(await exists(candidate))) return candidate
  }
}

/**
 * 上書きせずにコピーする。存在確認とコピーの間に同名ファイルができても、
 * `COPYFILE_EXCL` で失敗させて連番へ逃げる。
 */
export const copyWithoutOverwrite = async (targetDir: string, source: string): Promise<string> => {
  const name = basename(source)
  const ext = extname(name)
  const stem = basename(name, ext)

  for (let index = 0; ; index++) {
    const target = join(targetDir, index === 0 ? name : `${stem} (${index})${ext}`)
    try {
      await copyFile(source, target, constants.COPYFILE_EXCL)
      return target
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err
    }
  }
}

export const operateOnFiles = async (
  paths: string[],
  targetDir: string,
  mode: 'copy' | 'move',
  options: FileOpOptions = {}
): Promise<FileOpOutcome> => {
  const outcome: FileOpOutcome = {
    copied: 0,
    moved: 0,
    failed: 0,
    canceled: false,
    movedFrom: [],
    errors: [],
  }
  await mkdir(targetDir, { recursive: true })

  const limit = createLimiter(Math.max(1, options.concurrency ?? 4))
  const total = paths.length
  let done = 0

  const runOne = async (source: string) => {
    if (options.shouldStop?.()) {
      outcome.canceled = true
      return
    }

    try {
      if (mode === 'copy') {
        await copyWithoutOverwrite(targetDir, source)
        outcome.copied++
      } else {
        const target = await uniqueTargetPath(targetDir, source)
        try {
          await rename(source, target)
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== 'EXDEV') throw err
          await copyFile(source, target)
          await unlink(source)
        }
        outcome.moved++
        outcome.movedFrom.push(source)
      }
    } catch (err) {
      outcome.failed++
      outcome.errors.push(`${basename(source)}: ${(err as Error)?.message ?? String(err)}`)
    }

    done++
    options.onProgress?.(done, total)
  }

  await Promise.all(paths.map((source) => limit(() => runOne(source))))
  return outcome
}
