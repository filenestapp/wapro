import { Singleton } from '../../../utils/Singleton';
import { debugLogger } from '../../../utils/debug';
import { toast } from '../../../utils/toastUtils';
import { showLoadingOnButton, clearLoadingFromButton } from '../../../utils/buttonLoading';
import { t } from '../../i18nService';
import { WAProService } from '../../WAProService';
import { RegionSelector, SelectedRegion } from '../utils/RegionSelector';
import { ScreenshotCapture } from '../utils/ScreenshotCapture';
import { failureText } from '../../../utils/failureText';

/**
 * ScreenshotManager - Manages screenshot functionality

Coordinates screenshot operations including:
- Tab capture and region selection
- Canvas processing and cropping
- Multiple output methods (send, copy, download)
- User feedback and error handling
*/
export class ScreenshotManager extends Singleton<ScreenshotManager> {
  private regionSelector: RegionSelector;
  private screenshotCapture: ScreenshotCapture;
  private waPro?: WAProService;
  private chatId: string = '';

  constructor() {
    super();
    this.regionSelector = new RegionSelector();
    this.screenshotCapture = new ScreenshotCapture();
  }

  /**
   * Initialize manager with chat context
   */
  initialize(waPro: WAProService, chatId: string): void {
    this.waPro = waPro;
    this.chatId = chatId;
  }

  /**
   * Handle screenshot functionality with region selection
   *
   * @param screenshotBtn - Button element for loading state
   */
  async handleScreenshot(screenshotBtn: HTMLElement): Promise<void> {
    try {
      // Show initial instruction for first-time users
      const isFirstTime = !localStorage.getItem('wa-plus-screenshot-used');
      if (isFirstTime) {
        toast.info(t('capturingTab'), { duration: 4000 });
        localStorage.setItem('wa-plus-screenshot-used', 'true');
      }

      // Show loading state
      showLoadingOnButton(screenshotBtn);

      // Capture the current visible tab
      const canvas = await this.screenshotCapture.requestTabCapture();

      // Clear loading from button and show region selection
      clearLoadingFromButton(screenshotBtn);

      // Show region selection overlay
      const selectedRegion = await this.regionSelector.showRegionSelection(canvas);

      if (!selectedRegion) {
        // User cancelled selection
        return;
      }

      // Create cropped canvas based on selection
      const croppedCanvas = this.screenshotCapture.cropCanvas(canvas, selectedRegion);

      // Convert cropped canvas to blob
      const blob = await this.screenshotCapture.canvasToBlob(croppedCanvas, 0.9);

      // Process the screenshot
      await this.processScreenshot(blob, selectedRegion);

    } catch (error) {
      debugLogger.error('Screenshot error:', error);
      clearLoadingFromButton(screenshotBtn);

      // Show appropriate error message
      this.showError(error);
    }
  }

  /**
   * Process screenshot blob with multiple output methods
   *
   * @param blob - Screenshot blob
   * @param selectedRegion - Selected region with optional caption
   */
  private async processScreenshot(blob: Blob, selectedRegion: SelectedRegion): Promise<void> {
    try {
      // Create file from blob
      const file = this.screenshotCapture.blobToFile(
        blob,
        this.screenshotCapture.generateFilename('WAPro-screenshot')
      );

      // Try to send via WAPro
      if (this.waPro && this.waPro.sendFileMessage) {
        const caption = selectedRegion.caption || '';
        const result = await this.waPro.sendFileMessage(this.chatId, file, caption).catch(() => undefined);
        if (result?.messageSendResult === 'OK') toast.success(t('screenshotRegionSent'));
        else toast.error(t(result?.outcome === 'failed' ? 'screenshotRegionFailed' : 'companionReplyUnsure'));
      } else {
        // Fallback: Try clipboard first
        await this.fallbackMethods(blob);
      }
    } catch (error) {
      debugLogger.error('Error processing screenshot region:', error);
      toast.error(t('screenshotRegionFailed'));
      throw error;
    }
  }

  /**
   * Fallback methods when WAPro send is not available
   *
   * @param blob - Screenshot blob
   */
  private async fallbackMethods(blob: Blob): Promise<void> {
    // Try clipboard first
    try {
      await this.screenshotCapture.copyToClipboard(blob);
      toast.success(t('screenshotRegionCopied'));
      return;
    } catch (clipboardError) {
      debugLogger.warn('Clipboard not available:', clipboardError);
    }

    // Final fallback: Download the file
    this.screenshotCapture.downloadBlob(
      blob,
      this.screenshotCapture.generateFilename('whatsapp-screenshot')
    );
    toast.info(t('screenshotRegionDownloaded'));
  }

  /**
   * Show appropriate error message based on error type
   *
   * @param error - Error object
   */
  private showError(error: unknown): void {
    if (error instanceof Error) {
      if (error.message.includes('Runtime error')) {
        toast.error(t('extensionCommunicationFailed'));
      } else if (error.message.includes('Screenshot capture failed')) {
        toast.warning(t('tabCaptureFailed'));
      } else if (error.message.includes('cancelled')) {
        toast.info(t('screenshotCancelled'));
      } else if (error.message.includes('No screenshot data')) {
        toast.error(t('screenshotDataFailed'));
      } else if (error.message.includes('canvas context')) {
        toast.error(t('screenshotProcessFailed'));
      } else if (error.message.includes('No active tab')) {
        toast.error(t('noActiveTab'));
      } else {
        toast.error(`${t('screenshotFailed')}: ${failureText(error, t)}`);
      }
    } else {
      toast.error(t('screenshotFailed'));
    }

    // Suggest manual alternative for protected content
    setTimeout(() => {
      toast.info(t('screenshotTipManual'), { duration: 6000 });
    }, 2000);
  }
}
