import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { ScanningProgress } from './ScanningProgress'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
  }),
}))

describe('ScanningProgress', () => {
  it('タグ付け中は残り枚数と目安時間を出す', () => {
    render(<ScanningProgress current={233} total={7433} phase="tagging" />)

    const eta = screen.getByText(/gallery\.etaLine/)
    // 残り 7,200 枚 × 400 ms = 48 分
    expect(eta).toHaveTextContent('7,200')
    expect(eta).toHaveTextContent('48')
  })

  it('開始直後 (current 0) は全体の目安時間を出す', () => {
    render(<ScanningProgress current={0} total={7433} phase="tagging" />)

    const eta = screen.getByText(/gallery\.etaLine/)
    expect(eta).toHaveTextContent('7,433')
    expect(eta).toHaveTextContent('50')
  })

  it('スキャン中は目安時間を出さない', () => {
    render(<ScanningProgress current={10} total={100} phase="scanning" />)

    expect(screen.queryByText(/gallery\.etaLine/)).not.toBeInTheDocument()
  })

  it('タグ付けが完了したら目安時間を出さない', () => {
    render(<ScanningProgress current={100} total={100} phase="tagging" />)

    expect(screen.queryByText(/gallery\.etaLine/)).not.toBeInTheDocument()
  })
})
