export interface Image {
  id: number
  filepath: string
  scanned_at: string
  file_modified_at?: string
  processed?: boolean
}

export interface Tag {
  id: number
  name: string
  count?: number
  is_favorite?: boolean
  is_hidden?: boolean
}

export interface TagGroup {
  id: number
  name: string
  tags: Tag[]
}

/** タグの絞り込み条件。all はすべて含む (AND)、any はどれか含む (OR)、none は含まない (NOT) */
export interface TagFilter {
  all: string[]
  any: string[]
  none: string[]
}

/** タグ条件を名前付きで保存したもの */
export interface SmartFolder {
  id: number
  name: string
  filter: TagFilter
}

export interface ImageTag {
  image_id: number
  tag_id: number
  score: number
}

/** 自動アップデートの通知に含まれる情報のうち、UI が使う部分 */
export interface UpdateInfo {
  version?: string
  releaseName?: string
  releaseDate?: string
  releaseNotes?: string
}

/** app:checkForUpdates の戻り値 */
export interface UpdateCheckResult extends UpdateInfo {
  available: boolean
  htmlUrl?: string
  error?: string
  /** MSIX (Microsoft Store) 版。更新は Store が配信する */
  storeManaged?: boolean
}

/** db:exportTags の戻り値 */
export type TagExportResult =
  | { success: true; filePath: string; tags: number; images: number; links: number }
  | { success: false; canceled?: boolean; reason?: 'no-library' | 'error' }

/** db:importTags の戻り値 */
export type TagImportResultIpc =
  | {
      success: true
      tags: number
      linksAdded: number
      imagesMatched: number
      imagesMissing: number
    }
  | { success: false; canceled?: boolean; reason?: 'no-library' | 'invalid' | 'error' }

/** 画像のメタデータ。画像情報パネルと IPC で共有する */
export interface ImageMetadataInfo {
  text?: Record<string, string>
  width?: number
  height?: number
  format?: string
  size?: number
}

export interface Settings {
  threadCount: number
  language?: string
  libraryPath?: string
  watchEnabled?: boolean
  /** サムネイル生成の方針。fast = OS のサムネイル生成、high = sharp でデコード */
  thumbnailQuality?: 'fast' | 'high'
  /** スライドショーの設定 (最後に選んだ値を次回も使う) */
  slideshowInterval?: number
  slideshowLoop?: boolean
  slideshowShuffle?: boolean
}
