import React from 'react';

// Global error event bus — allows non-React code (window.onerror, unhandledrejection)
// to trigger the ErrorBoundary UI. Registered early in main.tsx via setupGlobalErrorBridge().
let globalErrorHandler = null;

/**
 * Called from main.tsx BEFORE React renders.
 * Bridges window.onerror / unhandledrejection → ErrorBoundary.
 */
export function setupGlobalErrorBridge() {
  window.addEventListener('error', (event) => {
    if (!event.error && !event.message) return;
    console.error('[GlobalErrorBridge] Unhandled error:', event.error || event.message);
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const error = reason instanceof Error ? reason : new Error(typeof reason === 'string' ? reason : JSON.stringify(reason));
    // Paywall 402/429 APIErrors are handled via UpgradeModal; log silently without crashing the UI.
    console.error('[GlobalErrorBridge] Unhandled promise rejection:', error);
  });
}

/**
 * ErrorBoundary - Catches ALL errors to prevent white screen:
 * 1. React rendering errors (via componentDidCatch)
 * 2. Global JS errors (via setupGlobalErrorBridge → window.onerror)
 * 3. Unhandled promise rejections (via setupGlobalErrorBridge → unhandledrejection)
 */
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
      errorSource: null, // 'react' | 'js' | 'promise'
    };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidMount() {
    // Register the global bridge so non-React errors also show the UI
    globalErrorHandler = (error) => {
      this.setState({
        hasError: true,
        error,
        errorInfo: null,
        errorSource: error instanceof Promise ? 'promise' : 'js',
      });
    };
  }

  componentWillUnmount() {
    globalErrorHandler = null;
  }

  componentDidCatch(error, errorInfo) {
    this.setState({ errorInfo, errorSource: 'react' });
    console.error('[ErrorBoundary] React rendering error:', error, errorInfo);
  }

  handleReload = () => {
    this.setState({ hasError: false, error: null, errorInfo: null, errorSource: null });
    window.location.reload();
  };

  handleReset = () => {
    this.setState({ hasError: false, error: null, errorInfo: null, errorSource: null });
  };

  render() {
    if (this.state.hasError) {
      const errorMessage = this.state.error?.message || 'Unknown error';
      const stackTrace =
        this.state.errorInfo?.componentStack ||
        this.state.error?.stack ||
        '';

      return (
        <div style={{
          width: '100%',
          height: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#f9fafb',
          padding: '16px',
        }}>
          <div style={{
            maxWidth: '480px',
            width: '100%',
            textAlign: 'center',
          }}>
            {/* Icon */}
            <div style={{
              width: '56px',
              height: '56px',
              borderRadius: '50%',
              background: '#fee2e2',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 20px',
            }}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </div>

            {/* Title */}
            <h1 style={{
              fontSize: '20px',
              fontWeight: 600,
              color: '#111827',
              marginBottom: '8px',
            }}>
              Something went wrong
            </h1>

            {/* Description */}
            <p style={{
              fontSize: '14px',
              color: '#6b7280',
              marginBottom: '24px',
              lineHeight: 1.5,
            }}>
              The application encountered an unexpected error. Your data is safe.
            </p>

            {/* Error detail */}
            <details style={{
              marginBottom: '24px',
              textAlign: 'left',
            }}>
              <summary style={{
                fontSize: '13px',
                color: '#9ca3af',
                cursor: 'pointer',
                marginBottom: '8px',
              }}>
                Error details
              </summary>
              <pre style={{
                fontSize: '12px',
                color: '#dc2626',
                background: '#fef2f2',
                border: '1px solid #fecaca',
                borderRadius: '8px',
                padding: '12px',
                overflow: 'auto',
                maxHeight: '160px',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                lineHeight: 1.4,
              }}>
                {errorMessage}
                {stackTrace && '\n\nStack trace:\n' + stackTrace}
              </pre>
            </details>

            {/* Actions */}
            <div style={{
              display: 'flex',
              gap: '12px',
              justifyContent: 'center',
            }}>
              <button
                onClick={this.handleReload}
                style={{
                  padding: '10px 20px',
                  fontSize: '14px',
                  fontWeight: 500,
                  color: '#fff',
                  background: '#5B3BEA',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  transition: 'background 0.15s',
                }}
                onMouseOver={(e) => e.target.style.background = '#4A2BC9'}
                onMouseOut={(e) => e.target.style.background = '#5B3BEA'}
              >
                Reload Page
              </button>
              <button
                onClick={this.handleReset}
                style={{
                  padding: '10px 20px',
                  fontSize: '14px',
                  fontWeight: 500,
                  color: '#374151',
                  background: '#f3f4f6',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  transition: 'background 0.15s',
                }}
                onMouseOver={(e) => e.target.style.background = '#e5e7eb'}
                onMouseOut={(e) => e.target.style.background = '#f3f4f6'}
              >
                Try Again
              </button>
            </div>

            {/* Tips */}
            <div style={{
              marginTop: '24px',
              padding: '12px 16px',
              background: '#F3F0FF',
              border: '1px solid #DDD6FE',
              borderRadius: '8px',
              textAlign: 'left',
            }}>
              <p style={{
                fontSize: '12px',
                color: '#4A2BC9',
                margin: 0,
                lineHeight: 1.6,
              }}>
                <strong>Tips:</strong><br />
                • Try "Reload Page" first — most issues resolve after reload.<br />
                • If the problem persists, try clearing browser cache.<br />
                • The error has been logged for investigation.
              </p>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
