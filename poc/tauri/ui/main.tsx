import './shim'
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from '@renderer/App'
import { ErrorBoundary } from '@renderer/components/ErrorBoundary'
import '@renderer/index.css'
import '@renderer/i18n'

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
)
