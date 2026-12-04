export type ProgressPhase = 'scanning' | 'tagging' | 'indexing'

/**
 * `scan:progress` のペイロードから表示するフェーズを決める。
 * キュー側は開始時点で image を持たないイベントを送るため、phase があればそれを優先する。
 */
export const resolveProgressPhase = (data: {
  image?: unknown
  phase?: ProgressPhase
}): ProgressPhase => data.phase ?? (data.image ? 'tagging' : 'scanning')
