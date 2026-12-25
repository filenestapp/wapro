import { IconManager } from './IconManager';
import { debugLogger } from '../../../utils/debug';
import { Singleton } from '../../../utils/Singleton';
import { t } from '../../i18nService';

/**
 * ButtonStyleManager - Manages button states, styling, and visual feedback
 */
export class ButtonStyleManager extends Singleton<ButtonStyleManager> {
  private iconManager: IconManager;
  private animationsInjected: boolean = false;

  constructor() {
    super();
    this.iconManager = IconManager.getInstance();
  }

  /**
   * Show enhanced loading state with spinner animation
   */
  async showLoadingState(button: HTMLElement): Promise<void> {
    try {
      // Load loading SVG
      const loadingSvg = await this.iconManager.loadSVGIcon('loading');

      const spinner = document.createElement('span');
      spinner.innerHTML = loadingSvg;
      spinner.style.cssText = `
        display: inline-block;
        animation: spin 1s linear infinite;
      `;

      // Inject CSS animations if not already present
      this.injectAnimations();

      button.innerHTML = '';
      button.appendChild(spinner);

      // Set SVG dimensions for consistency
      this.iconManager.setSVGDimensions(spinner);

      button.style.color = '#2196F3';
      button.style.opacity = '0.8';
      (button as HTMLButtonElement).disabled = true;
      button.title = t('loading');
    } catch (error) {
      debugLogger.warn('Failed to load spinner SVG, using fallback', error);
      // Fallback to simple loading text
      button.innerHTML = '•••';
      button.style.color = '#2196F3';
      button.style.opacity = '0.8';
      (button as HTMLButtonElement).disabled = true;
      button.title = t('loading');
    }
  }

  /**
   * Reset button to original state
   */
  resetButtonState(
    button: HTMLElement,
    originalContent: string,
    originalTitle: string
  ): void {
    button.innerHTML = originalContent;
    button.style.color = '';
    button.style.opacity = '';
    (button as HTMLButtonElement).disabled = false;
    button.title = originalTitle;
  }

  /**
   * Apply success state to button
   */
  async showSuccessState(button: HTMLElement): Promise<void> {
    try {
      const checkIcon = await this.iconManager.loadSVGIcon('check');
      button.innerHTML = checkIcon;
      this.iconManager.setSVGDimensions(button);
      button.style.color = 'var(--wapro-grape-text, #5B3BEA)';
    } catch (error) {
      debugLogger.warn('Failed to load check icon', error);
      button.innerHTML = '✓';
      button.style.color = 'var(--wapro-grape-text, #5B3BEA)';
    }
  }

  /**
   * Apply error state to button
   */
  async showErrorState(button: HTMLElement): Promise<void> {
    try {
      const errorIcon = await this.iconManager.loadSVGIcon('settings');
      button.innerHTML = errorIcon;
      this.iconManager.setSVGDimensions(button);
      button.style.color = '#dc3545';
    } catch (error) {
      debugLogger.warn('Failed to load error icon', error);
      button.innerHTML = '✕';
      button.style.color = '#dc3545';
    }
  }

  /**
   * Disable button with visual feedback
   */
  disableButton(button: HTMLElement, reason: string = t('disabled')): void {
    (button as HTMLButtonElement).disabled = true;
    button.style.opacity = '0.5';
    button.style.cursor = 'not-allowed';
    button.title = reason;
  }

  /**
   * Enable button and restore normal state
   */
  enableButton(button: HTMLElement): void {
    (button as HTMLButtonElement).disabled = false;
    button.style.opacity = '';
    button.style.cursor = '';
  }

  /**
   * Inject CSS animations for button states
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
      debugLogger.log('Button animations injected');
    }
  }

  /**
   * Cleanup injected CSS styles
   * Call this when the extension is unloaded or before page reload
   */
  cleanup(): void {
    const styleTag = document.head.querySelector('style[data-wa-plus-spinner]');
    if (styleTag && styleTag.parentNode) {
      styleTag.parentNode.removeChild(styleTag);
      this.animationsInjected = false;
      debugLogger.log('[ButtonStyleManager] CSS animations cleaned up');
    }
  }

  /**
   * Get cleanup status
   */
  isCleanedUp(): boolean {
    return !this.animationsInjected || !document.head.querySelector('style[data-wa-plus-spinner]');
  }
}
