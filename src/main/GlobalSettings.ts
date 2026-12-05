import { app } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'

export interface GlobalSettingsData {
  recentLibraries: string[]
  lastOpenLibrary: string | null
}

const DEFAULT_SETTINGS: GlobalSettingsData = {
  recentLibraries: [],
  lastOpenLibrary: null,
}

export class GlobalSettings {
  private path: string
  private data: GlobalSettingsData

  constructor(filePath = join(app.getPath('userData'), 'global-settings.json')) {
    this.path = filePath
    this.data = this.load()
  }

  private load(): GlobalSettingsData {
    try {
      if (existsSync(this.path)) {
        const parsed = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<GlobalSettingsData>
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          recentLibraries: Array.isArray(parsed.recentLibraries) ? parsed.recentLibraries : [],
        }
      }
    } catch (e) {
      console.error('Failed to load global settings', e)
    }
    return { ...DEFAULT_SETTINGS, recentLibraries: [] }
  }

  /** 書き込み中に落ちても既定の JSON を壊さないよう、tmp へ書いてから置き換える */
  private save() {
    const tmpPath = `${this.path}.tmp`
    try {
      writeFileSync(tmpPath, JSON.stringify(this.data, null, 2))
      renameSync(tmpPath, this.path)
    } catch (e) {
      console.error('Failed to save global settings', e)
      try {
        unlinkSync(tmpPath)
      } catch {
        // 残骸が無ければ何もしない
      }
    }
  }

  get recentLibraries(): string[] {
    return this.data.recentLibraries
  }

  get lastOpenLibrary(): string | null {
    return this.data.lastOpenLibrary
  }

  addRecentLibrary(path: string) {
    if (!path) return
    // Remove if exists to move to top
    this.data.recentLibraries = this.data.recentLibraries.filter((p) => p !== path)
    this.data.recentLibraries.unshift(path)
    // Keep max 10
    if (this.data.recentLibraries.length > 10) {
      this.data.recentLibraries.length = 10
    }
    this.data.lastOpenLibrary = path
    this.save()
  }

  setLastOpenLibrary(path: string | null) {
    this.data.lastOpenLibrary = path
    this.save()
  }
}

export const globalSettings = new GlobalSettings()
