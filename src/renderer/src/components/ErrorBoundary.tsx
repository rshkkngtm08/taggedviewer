import { Component, type ErrorInfo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
  message?: string
}

/** 描画中の例外で真っ白にならないよう、案内と再読み込みを出す */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { hasError: true, message: error instanceof Error ? error.message : String(error) }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('[UI] Render error', error, info.componentStack)
  }

  render() {
    if (!this.state.hasError) return this.props.children

    return <ErrorFallback message={this.state.message} />
  }
}

export const ErrorFallback = ({ message }: { message?: string }) => {
  const { t } = useTranslation()

  return (
    <div
      role="alert"
      className="h-screen flex flex-col items-center justify-center gap-4 bg-gray-950 text-gray-200 p-8 text-center"
    >
      <h1 className="text-lg font-bold">{t('error.title')}</h1>
      <p className="text-sm text-gray-400 max-w-lg">{t('error.description')}</p>
      {message && (
        <pre className="text-xs text-gray-500 max-w-lg overflow-auto whitespace-pre-wrap">
          {message}
        </pre>
      )}
      <button
        onClick={() => window.location.reload()}
        className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-bold"
      >
        {t('error.reload')}
      </button>
    </div>
  )
}
