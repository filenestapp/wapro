import { Singleton } from '../../../utils/Singleton';
import { IconManager } from './IconManager';
import { debugLogger } from '../../../utils/debug';
import { contentI18n, t } from '../../../services/i18nService';

/**
 * Execution tip state
 */
export type TipState = 'loading' | 'success' | 'error';

/**
 * Execution tip configuration
 */
export interface TipConfig {
  actionName: string;
  duration?: number; // Auto-remove after duration (ms), 0 = no auto-remove
}

/**
 * ExecutionTipManager - Manages execution tip UI for function actions

Provides visual feedback during function execution with three-state system:
- Loading: Purple gradient with spinner animation
- Success: Green gradient with checkmark
- Error: Red gradient with error message
 */
export class ExecutionTipManager extends Singleton<ExecutionTipManager> {
  private iconManager: IconManager;
  private animationsInjected: boolean = false;
  private activeTips: Set<HTMLElement> = new Set();

  constructor() {
    super();
    this.iconManager = IconManager.getInstance();
  }

  /**
   * Show execution tip for a button action
   *
   * @param button - The button element to position tip near
   * @param config - Tip configuration with action name and optional duration
   * @returns The tip element for later updates
   */
  async showTip(button: HTMLElement, config: TipConfig): Promise<HTMLElement> {
    const buttonRect = button.getBoundingClientRect();

    // Create tip element - position at top-right of button
    const tip = document.createElement('div');
    tip.className = 'wa-plus-execution-tip';
    tip.style.cssText = `
      position: fixed;
      left: ${buttonRect.right}px;
      top: ${buttonRect.top - 40}px;
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      color: white;
      padding: 6px 10px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 500;
      box-shadow: 0 2px 8px rgba(0,0,0,0.12);
      z-index: 2147483647;
      display: flex;
      align-items: center;
      gap: 5px;
      animation: fadeIn 0.2s ease-out;
      white-space: nowrap;
    `;

    // Load and add loading SVG icon
    const loadingSvg = await this.iconManager.loadSVGIcon('loading');
    const spinner = document.createElement('span');
    spinner.innerHTML = loadingSvg;
    spinner.style.cssText = `
      display: inline-block;
      animation: spin 1s linear infinite;
    `;
    this.iconManager.setSVGDimensions(spinner);

    // Add action name text
    const textSpan = document.createElement('span');
    textSpan.textContent = config.actionName;

    tip.appendChild(spinner);
    tip.appendChild(textSpan);

    // Inject CSS animations if needed
    this.injectAnimations();

    // Add to document
    document.body.appendChild(tip);

    // Track active tip
    this.activeTips.add(tip);

    // Adjust position if would go off top of screen
    setTimeout(() => {
      const tipRect = tip.getBoundingClientRect();
      if (tipRect.top < 10) {
        tip.style.top = `${buttonRect.bottom + 8}px`;
      }
    }, 0);

    // Auto-remove after duration if specified
    if (config.duration && config.duration > 0) {
      setTimeout(() => {
        this.removeTip(tip);
      }, config.duration);
    }

    debugLogger.log('[ExecutionTip] Tip shown for action:', config.actionName);
    return tip;
  }

  /**
   * Update tip to success state
   *
   * @param tip - The tip element to update
   */
  async updateToSuccess(tip: HTMLElement): Promise<void> {
    if (!tip || !tip.parentNode) {
      debugLogger.warn('[ExecutionTip] Cannot update success: tip not found');
      return;
    }

    // Update background to success color
    tip.style.background = 'linear-gradient(135deg, #28a745 0%, #20c997 100%)';

    // Replace spinner with checkmark icon
    const spinner = tip.querySelector('span:first-child') as HTMLSpanElement;
    if (spinner) {
      const checkIcon = await this.iconManager.loadSVGIcon('check');
      spinner.innerHTML = checkIcon;
      spinner.style.animation = 'none';
      this.iconManager.setSVGDimensions(spinner);
    }

    // Update text
    const textSpan = tip.querySelector('span:last-child');
    if (textSpan) {
      textSpan.textContent = contentI18n.t('done');
    }

    debugLogger.log('[ExecutionTip] Tip updated to success state');
  }

  /**
   * Update tip to error state
   *
   * @param tip - The tip element to update
   * @param error - Error object or message
   */
  async updateToError(tip: HTMLElement, error: Error | string): Promise<void> {
    if (!tip || !tip.parentNode) {
      debugLogger.warn('[ExecutionTip] Cannot update error: tip not found');
      return;
    }

    // Update background to error color
    tip.style.background = 'linear-gradient(135deg, #dc3545 0%, #c82333 100%)';

    // Replace spinner with error icon
    const spinner = tip.querySelector('span:first-child') as HTMLSpanElement;
    if (spinner) {
      const errorIcon = await this.iconManager.loadSVGIcon('settings');
      spinner.innerHTML = errorIcon;
      spinner.style.animation = 'none';
      this.iconManager.setSVGDimensions(spinner);
    }

    // Update text with error message
    const errorMessage = error instanceof Error ? error.message : error;
    const textSpan = tip.querySelector('span:last-child');
    if (textSpan) {
      textSpan.textContent = t('errorWithReason').replace('{0}', () => errorMessage);
    }

    debugLogger.log('[ExecutionTip] Tip updated to error state:', errorMessage);
  }

  /**
   * Remove tip from DOM and cleanup
   *
   * @param tip - The tip element to remove
   */
  removeTip(tip: HTMLElement): void {
    if (!tip || !tip.parentNode) {
      return;
    }

    // Fade out animation
    tip.style.transition = 'opacity 0.3s ease-out';
    tip.style.opacity = '0';

    setTimeout(() => {
      if (tip.parentNode) {
        tip.remove();
      }
      this.activeTips.delete(tip);
      debugLogger.log('[ExecutionTip] Tip removed');
    }, 300);
  }

  /**
   * Remove all active tips
   */
  removeAllTips(): void {
    this.activeTips.forEach(tip => this.removeTip(tip));
    debugLogger.log('[ExecutionTip] All tips removed');
  }

  /**
   * Get count of active tips
   */
  getActiveTipCount(): number {
    return this.activeTips.size;
  }

  /**
   * Inject CSS animations for tips
   */
  private injectAnimations(): void {
    if (this.animationsInjected) {
      return;
    }

    if (!document.head.querySelector('style[data-wa-plus-spinner]')) {
      const style = document.createElement('style');
      style.setAttribute('data-wa-plus-spinner', 'true');
      style.textContent = `
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(-10px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `;
      document.head.appendChild(style);
      this.animationsInjected = true;
      debugLogger.log('[ExecutionTip] Animations injected');
    }
  }

  /**
   * Cleanup injected CSS styles and active tips
   * Call this when the extension is unloaded or before page reload
   */
  cleanup(): void {
    // Remove all active tips
    this.removeAllTips();

    // Remove CSS styles
    const styleTag = document.head.querySelector('style[data-wa-plus-spinner]');
    if (styleTag && styleTag.parentNode) {
      styleTag.parentNode.removeChild(styleTag);
      this.animationsInjected = false;
      debugLogger.log('[ExecutionTipManager] CSS animations cleaned up');
    }
  }

  /**
   * Get cleanup status
   */
  isCleanedUp(): boolean {
    return this.activeTips.size === 0 && (!this.animationsInjected || !document.head.querySelector('style[data-wa-plus-spinner]'));
  }
}
