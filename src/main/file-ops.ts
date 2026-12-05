/**
 * 選択画像のコピー / 移動。
 *
 * 移動先に同名ファイルがあるときは連番を付けて上書きしない。
 * 別ボリュームへの移動は rename が EXDEV で失敗するので、コピーしてから削除する。
 */
import { constants } from 'fs'
import { access, copyFile, mkdir, rename, unlink } from 'fs/promises'
import { basename, extname, join } from 'path'

export interface FileOpOutcome {
  copied: number
  moved: number
  failed: number
  /** 移動で元の場所から消えたファイル (DB から消す対象) */
  movedFrom: string[]
  errors: string[]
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
  mode: 'copy' | 'move'
): Promise<FileOpOutcome> => {
  const outcome: FileOpOutcome = { copied: 0, moved: 0, failed: 0, movedFrom: [], errors: [] }
  await mkdir(targetDir, { recursive: true })

  for (const source of paths) {
    try {
      if (mode === 'copy') {
        await copyWithoutOverwrite(targetDir, source)
        outcome.copied++
        continue
      }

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
    } catch (err) {
      outcome.failed++
      outcome.errors.push(`${basename(source)}: ${(err as Error)?.message ?? String(err)}`)
    }
  }

  return outcome
}
