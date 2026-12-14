import { debugLogger } from '../../../utils/debug';
import { t } from '../../i18nService';

/**
 * ScreenshotCapture - Handles screenshot capture operations

Manages:
- Tab capture via Chrome extension API
- Canvas creation and image loading
- Error handling for capture failures
- Canvas cropping utilities
*/
export class ScreenshotCapture {
  private static readonly desktopBridgeChannel = 'WA_PRO_DESKTOP_BRIDGE';
  private static readonly desktopCaptureTimeoutMs = 15_000;

  /**
   * Request tab capture via background script
   *
   * @returns Promise resolving to canvas with captured screenshot
   * @throws Error if capture fails
   */
  async requestTabCapture(): Promise<HTMLCanvasElement> {
    if (this.isDesktopRuntime()) {
      const dataUrl = await this.requestDesktopCapture();
      return this.dataUrlToCanvas(dataUrl);
    }

    return this.requestChromeTabCapture();
  }

  private isDesktopRuntime(): boolean {
    return document.documentElement.dataset.waProDesktop === 'true';
  }

  private requestDesktopCapture(): Promise<string> {
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timeout = window.setTimeout(() => {
        window.removeEventListener('message', handleResponse);
        reject(new Error('Desktop screenshot capture timed out'));
      }, ScreenshotCapture.desktopCaptureTimeoutMs);

      const handleResponse = (event: MessageEvent) => {
        if (
          event.source !== window ||
          event.origin !== window.location.origin ||
          event.data?.channel !== ScreenshotCapture.desktopBridgeChannel ||
          event.data?.type !== 'CAPTURE_SCREENSHOT_RESPONSE' ||
          event.data?.requestId !== requestId
        ) {
          return;
        }

        window.clearTimeout(timeout);
        window.removeEventListener('message', handleResponse);

        if (!event.data.success || !event.data.dataUrl) {
          reject(
            new Error(event.data.error || 'Desktop screenshot capture failed')
          );
          return;
        }

        resolve(event.data.dataUrl);
      };

      window.addEventListener('message', handleResponse);
      window.postMessage(
        {
          channel: ScreenshotCapture.desktopBridgeChannel,
          type: 'CAPTURE_SCREENSHOT_REQUEST',
          requestId,
        },
        window.location.origin
      );
    });
  }

  private requestChromeTabCapture(): Promise<HTMLCanvasElement> {
    return new Promise((resolve, reject) => {
      // Send message to background script to capture screenshot
      chrome.runtime.sendMessage(
        { type: 'CAPTURE_SCREENSHOT' },
        (response: { success: boolean; dataUrl?: string; error?: string }) => {
          if (chrome.runtime.lastError) {
            reject(new Error('Runtime error: ' + chrome.runtime.lastError.message));
            return;
          }

          if (!response.success) {
            reject(new Error(response.error || 'Screenshot capture failed'));
            return;
          }

          if (!response.dataUrl) {
            reject(new Error('No screenshot data returned'));
            return;
          }

          // Convert data URL to canvas
          this.dataUrlToCanvas(response.dataUrl)
            .then(resolve)
            .catch(reject);
        }
      );
    });
  }

  /**
   * Convert data URL to HTMLCanvasElement
   *
   * @param dataUrl - Base64 encoded image data
   * @returns Promise resolving to canvas element
   */
  private async dataUrlToCanvas(dataUrl: string): Promise<HTMLCanvasElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Cannot get canvas context'));
          return;
        }

        ctx.drawImage(img, 0, 0);
        resolve(canvas);
      };

      img.onerror = () => {
        reject(new Error('Failed to load screenshot image'));
      };

      img.src = dataUrl;
    });
  }

  /**
   * Crop canvas to selected region
   *
   * @param originalCanvas - Source canvas to crop
   * @param region - Region definition with x, y, width, height
   * @returns New canvas with cropped content
   */
  cropCanvas(originalCanvas: HTMLCanvasElement, region: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): HTMLCanvasElement {
    const croppedCanvas = document.createElement('canvas');
    croppedCanvas.width = region.width;
    croppedCanvas.height = region.height;

    const ctx = croppedCanvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(
        originalCanvas,
        region.x, region.y, region.width, region.height,
        0, 0, region.width, region.height
      );
    }

    return croppedCanvas;
  }

  /**
   * Convert canvas to blob
   *
   * @param canvas - Canvas to convert
   * @param quality - Image quality (0-1), default 0.9
   * @returns Promise resolving to PNG blob
   */
  async canvasToBlob(canvas: HTMLCanvasElement, quality = 0.9): Promise<Blob> {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Failed to convert canvas to blob'));
        }
      }, 'image/png', quality);
    });
  }

  /**
   * Download blob as file (fallback method)
   *
   * @param blob - Blob to download
   * @param filename - Download filename
   */
  downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /**
   * Copy blob to clipboard
   *
   * @param blob - Blob to copy
   * @returns Promise resolving when copied
   */
  async copyToClipboard(blob: Blob): Promise<void> {
    if (!navigator.clipboard || !navigator.clipboard.write) {
      throw new Error('Clipboard API not available');
    }

    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': blob })
    ]);
  }

  /**
   * Create file from blob
   *
   * @param blob - Source blob
   * @param filename - Filename for the file
   * @returns File object
   */
  blobToFile(blob: Blob, filename: string): File {
    return new File([blob], filename, { type: 'image/png' });
  }

  /**
   * Generate screenshot filename with timestamp
   *
   * @param prefix - Filename prefix
   * @returns Generated filename
   */
  generateFilename(prefix = 'WAPro-screenshot'): string {
    return `${prefix}-${Date.now()}.png`;
  }
}
