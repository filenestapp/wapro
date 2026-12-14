/**
 * Debug Logger Utility for Panel (React App)
 *
 * Usage:
 * - Visit https://web.whatsapp.com/?debug=1 to enable debug logs
 * - Development environment: debug enabled by default
 * - Production environment: debug disabled by default
 *
 * This works with the content script debug logger to provide consistent logging across the extension.
 */

class DebugLogger {
  private enabled: boolean = false;
  private readonly STORAGE_KEY = 'wa_plus_debug_enabled';

  constructor() {
    this.init();
  }

  private init(): void {
    // Check URL parameter first (passed from parent window)
    const urlParams = new URLSearchParams(window.location.search);
    const debugParam = urlParams.get('debug');

    if (debugParam === '1' || debugParam === 'true') {
      this.enabled = true;
      console.log('%c[WA Plus Panel] Debug mode enabled via URL parameter', 'color: #00ff00; font-weight: bold');
      return;
    }

    if (debugParam === '0' || debugParam === 'false') {
      this.enabled = false;
      //console.log('[WA Plus Panel] Debug mode disabled via URL parameter');
      return;
    }

    // Check localStorage (shared with content script)
    try {
      const stored = localStorage.getItem(this.STORAGE_KEY);
      if (stored !== null) {
        this.enabled = stored === 'true';
        if (this.enabled) {
          console.log('[WA Plus Panel] Debug mode enabled via localStorage');
        }
        return;
      }
    } catch (e) {
      // Ignore localStorage errors
    }

    // Check build environment using global variable (set by Vite)
    // This check happens at build time for dev builds
    // @ts-ignore
    if (typeof __WA_PLUS_ENV !== 'undefined' && __WA_PLUS_ENV === 'development') {
      this.enabled = true;
      console.log('[WA Plus Panel] Debug mode enabled (development build)');
      return;
    }

    // Default: disabled in production builds
    // Can be enabled via URL parameter (?debug=1) or localStorage
    this.enabled = false;
  }

  /**
   * Check if debug mode is enabled
   */
  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Enable debug mode (persists to localStorage)
   */
  enable(): void {
    this.enabled = true;
    try {
      localStorage.setItem(this.STORAGE_KEY, 'true');
    } catch (e) {
      // Ignore localStorage errors
    }
    console.log('%c[WA Plus Panel] Debug mode enabled', 'color: #00ff00; font-weight: bold');
  }

  /**
   * Disable debug mode (persists to localStorage)
   */
  disable(): void {
    this.enabled = false;
    try {
      localStorage.setItem(this.STORAGE_KEY, 'false');
    } catch (e) {
      // Ignore localStorage errors
    }
    console.log('[WA Plus Panel] Debug mode disabled');
  }

  /**
   * Log message only when debug mode is enabled
   */
  log(...args: any[]): void {
    if (this.enabled) {
      console.log('[WA Plus Panel]', ...args);

      // Output call stack for debugging
      // const stack = new Error().stack;
      // if (stack) {
      //   // Remove the first 3 lines (Error, log method, and this line)
      //   const callStack = stack.split('\n').slice(3);
      //   console.log('[Call Stack]', callStack.join('\n'));
      // }
    }
  }

  /**
   * Log warning only when debug mode is enabled
   */
  warn(...args: any[]): void {
    if (this.enabled) {
      console.warn('[WA Plus Panel]', ...args);
    }
  }

  /**
   * Log error (always shown regardless of debug mode)
   */
  error(...args: any[]): void {
    console.error('[WA Plus Panel]', ...args);
  }

  /**
   * Log info only when debug mode is enabled
   */
  info(...args: any[]): void {
    if (this.enabled) {
      console.info('[WA Plus Panel]', ...args);
    }
  }

  /**
   * Create a group only when debug mode is enabled
   */
  group(label: string): void {
    if (this.enabled) {
      console.group(label);
    }
  }

  /**
   * End a group only when debug mode is enabled
   */
  groupEnd(): void {
    if (this.enabled) {
      console.groupEnd();
    }
  }

  /**
   * Log table only when debug mode is enabled
   */
  table(data: any): void {
    if (this.enabled) {
      console.table(data);
    }
  }

  /**
   * Measure performance only when debug mode is enabled
   */
  time(label: string): void {
    if (this.enabled) {
      console.time(label);
    }
  }

  /**
   * End performance measurement only when debug mode is enabled
   */
  timeEnd(label: string): void {
    if (this.enabled) {
      console.timeEnd(label);
    }
  }

  /**
   * Trace function calls only when debug mode is enabled
   */
  trace(...args: any[]): void {
    if (this.enabled) {
      console.trace('[WA Plus Panel]', ...args);
    }
  }
}

// Export singleton instance
export const debugLogger = new DebugLogger();

// Convenience exports for common usage
// These call debugLogger methods (not console directly) to support runtime debug control
export const debugLog = (...args: any[]) => debugLogger.log(...args);
export const debugWarn = (...args: any[]) => debugLogger.warn(...args);
export const debugError = (...args: any[]) => debugLogger.error(...args);
export const debugInfo = (...args: any[]) => debugLogger.info(...args);
export const debugGroup = (label: string) => debugLogger.group(label);
export const debugGroupEnd = () => debugLogger.groupEnd();
export const debugTable = (data: any) => debugLogger.table(data);
export const debugTime = (label: string) => debugLogger.time(label);
export const debugTimeEnd = (label: string) => debugLogger.timeEnd(label);
export const isDebugEnabled = () => debugLogger.isEnabled();
export const enableDebug = () => debugLogger.enable();
export const disableDebug = () => debugLogger.disable();

export default debugLogger;
