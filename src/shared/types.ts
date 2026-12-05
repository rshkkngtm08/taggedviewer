export interface Image {
  id: number
  filepath: string
  hash?: string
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
