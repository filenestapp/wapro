import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import ErrorBoundary, { setupGlobalErrorBridge } from './components/ErrorBoundary'
import './index.css'
import { initCrashLogger } from './utils/crashLogger'

// Register global error handlers before anything else
initCrashLogger()
setupGlobalErrorBridge()

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Root element not found')

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
)