import { describe, it, expect } from 'vitest'
import { etaParts, estimateTaggingRemainingMs, TAGGING_MS_PER_IMAGE } from './eta'

describe('estimateTaggingRemainingMs', () => {
  it('1 枚あたりの実測値 (400 ms) で残り時間を出す', () => {
    expect(TAGGING_MS_PER_IMAGE).toBe(400)
    expect(estimateTaggingRemainingMs(10)).toBe(4000)
  })

  it('7,433 枚なら約 50 分になる', () => {
    expect(estimateTaggingRemainingMs(7433)).toBe(2973200)
    expect(etaParts(estimateTaggingRemainingMs(7433))).toEqual({
      key: 'gallery.etaMinutes',
      params: { minutes: 50 },
    })
  })

  it('残り 0 枚以下は 0 にする', () => {
    expect(estimateTaggingRemainingMs(0)).toBe(0)
    expect(estimateTaggingRemainingMs(-5)).toBe(0)
  })
})

describe('etaParts', () => {
  it('1 分未満は専用の文言', () => {
    expect(etaParts(0)).toEqual({ key: 'gallery.etaLessThanMinute' })
    expect(etaParts(29_000)).toEqual({ key: 'gallery.etaLessThanMinute' })
  })

  it('1 時間未満は分だけ', () => {
    expect(etaParts(60_000)).toEqual({ key: 'gallery.etaMinutes', params: { minutes: 1 } })
    expect(etaParts(29 * 60_000)).toEqual({ key: 'gallery.etaMinutes', params: { minutes: 29 } })
  })

  it('1 時間以上は時間と分に分ける', () => {
    expect(etaParts(60 * 60_000)).toEqual({
      key: 'gallery.etaHours',
      params: { hours: 1, minutes: 0 },
    })
    expect(etaParts(90 * 60_000)).toEqual({
      key: 'gallery.etaHours',
      params: { hours: 1, minutes: 30 },
    })
  })
})
