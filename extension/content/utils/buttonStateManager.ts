import { debugLogger } from './debug';
import { t } from '../services/i18nService';

/**
 * Button state manager for handling loading states
 * Provides a unified way to manage button loading states across the application
 */
export class ButtonStateManager {
  private button: HTMLButtonElement;
  private originalButtonText: string;
  private originalCursor: string;
  private originalPointerEvents: string;
  private originalOpacity: string;
  private originalDisabled: boolean;
  private isLoading: boolean = false;

  constructor(button: HTMLButtonElement) {
    this.button = button;
    this.originalButtonText = button.textContent || '';
    this.originalCursor = button.style.cursor || '';
    this.originalPointerEvents = button.style.pointerEvents || '';
    this.originalOpacity = button.style.opacity || '';
    this.originalDisabled = button.disabled;
  }

  /**
   * Set button to loading state
   * Shows spinner with "Processing..." text and disables interaction
   */
  setLoadingState(): void {
    if (this.isLoading) {
      debugLogger.warn('[ButtonStateManager] Button already in loading state');
      return;
    }

    this.isLoading = true;
    this.button.disabled = true;
    this.button.innerHTML = `<span class="loading-spinner"></span> ${t('processing')}`;
    this.button.style.cursor = 'wait';
    this.button.style.pointerEvents = 'none';
    this.button.style.opacity = '0.7';

    debugLogger.log('[ButtonStateManager] Button set to loading state');
  }

  /**
   * Restore button to original state
   * Resets text, cursor, and enables interaction
   */
  restoreState(): void {
    if (!this.isLoading) {
      debugLogger.warn('[ButtonStateManager] Button not in loading state');
      return;
    }

    this.isLoading = false;
    this.button.disabled = this.originalDisabled;
    this.button.textContent = this.originalButtonText;
    this.button.style.cursor = this.originalCursor;
    this.button.style.pointerEvents = this.originalPointerEvents;
    this.button.style.opacity = this.originalOpacity;

    debugLogger.log('[ButtonStateManager] Button state restored');
  }

  /**
   * Set button to error state
   * Shows error icon and message temporarily
   * @param errorMessage - Error message to display
   * @param duration - Duration in ms before restoring (default: 2000ms)
   */
  setErrorState(errorMessage?: string, duration: number = 2000): void {
    const errorText = errorMessage || t('failedToExecute') || 'Failed';
    this.button.innerHTML = `<span style="color: #dc3545;">❌ ${errorText}</span>`;

    setTimeout(() => {
      if (this.isLoading) {
        this.setLoadingState();
      } else {
        this.restoreState();
      }
    }, duration);
  }

  /**
   * Set button to success state
   * Shows success icon and message temporarily
   * @param successMessage - Success message to display
   * @param duration - Duration in ms before restoring (default: 1500ms)
   */
  setSuccessState(successMessage?: string, duration: number = 1500): void {
    const successText = successMessage || t('functionExecuted') || 'Success';
    this.button.innerHTML = `<span style="color: #5B3BEA;">✓ ${successText}</span>`;

    setTimeout(() => {
      if (this.isLoading) {
        this.setLoadingState();
      } else {
        this.restoreState();
      }
    }, duration);
  }

  /**
   * Check if button is currently in loading state
   */
  isInLoadingState(): boolean {
    return this.isLoading;
  }

  /**
   * Update button text (while preserving loading state if applicable)
   * @param text - New text to display
   */
  updateText(text: string): void {
    if (this.isLoading) {
      // If in loading state, don't update (loading state takes priority)
      debugLogger.warn('[ButtonStateManager] Cannot update text while in loading state');
      return;
    }
    this.originalButtonText = text;
    this.button.textContent = text;
  }

  /**
   * Destroy the manager and clean up
   * Restores button to original state before cleanup
   */
  destroy(): void {
    if (this.isLoading) {
      this.restoreState();
    }
    debugLogger.log('[ButtonStateManager] Button state manager destroyed');
  }
}

/**
 * Factory function to create a button state manager
 * @param button - The button element to manage
 * @returns ButtonStateManager instance
 */
export function createButtonStateManager(button: HTMLButtonElement): ButtonStateManager {
  return new ButtonStateManager(button);
}
