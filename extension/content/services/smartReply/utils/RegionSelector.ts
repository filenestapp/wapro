import { debugLogger } from '../../../utils/debug';
import { t } from '../../i18nService';

/**
 * Screenshot region selection result
 */
export interface SelectedRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  caption?: string;
}

/**
 * RegionSelector - Manages screenshot region selection overlay

Handles interactive region selection with:
- Fullscreen canvas preview
- Mouse-based region selection
- Keyboard shortcuts (Enter/Escape)
- Optional caption input
- Visual feedback and instructions
*/
export class RegionSelector {
  private overlay?: HTMLDivElement;
  private selectionBox?: HTMLDivElement;
  private isSelecting = false;
  private startX = 0;
  private startY = 0;
  private selectedRegion?: SelectedRegion;
  private canvasScale = 1;

  /**
   * Show region selection overlay for screenshot
   *
   * @param canvas - Source canvas to select region from
   * @returns Promise resolving to selected region or null if cancelled
   */
  async showRegionSelection(canvas: HTMLCanvasElement): Promise<SelectedRegion | null> {
    return new Promise((resolve) => {
      // Create overlay elements
      this.overlay = document.createElement('div');
      const preview = document.createElement('canvas');
      this.selectionBox = document.createElement('div');
      const instructions = document.createElement('div');
      const buttonContainer = document.createElement('div');

      // Setup fullscreen preview canvas
      const screenWidth = window.innerWidth;
      const screenHeight = window.innerHeight;

      // Calculate scale to fit fullscreen while maintaining aspect ratio
      const scaleX = screenWidth / canvas.width;
      const scaleY = screenHeight / canvas.height;
      this.canvasScale = Math.min(scaleX, scaleY);

      preview.width = canvas.width * this.canvasScale;
      preview.height = canvas.height * this.canvasScale;

      const previewCtx = preview.getContext('2d');
      if (previewCtx) {
        previewCtx.drawImage(canvas, 0, 0, preview.width, preview.height);
      }

      // Setup overlay styles
      this.setupOverlayStyles(this.overlay, preview, instructions, buttonContainer);

      // Setup selection box styles
      this.selectionBox.style.cssText = `
        position: absolute;
        border: 2px dashed #00ff00;
        background: rgba(0, 255, 0, 0.1);
        pointer-events: none;
        display: none;
      `;

      // Setup instructions
      instructions.innerHTML = `🖼️ ${t('screenshotPreview')}<br><small>${t('screenshotKeyboardHint')}</small>`;

      // Create caption input and buttons
      const { captionContainer, captionInput } = this.createCaptionInput();
      const { confirmBtn, cancelBtn } = this.createButtons();

      // Append all elements
      this.setupOverlayContent(this.overlay, preview, this.selectionBox, instructions, buttonContainer, captionContainer, confirmBtn, cancelBtn);

      // Setup event handlers
      this.setupEventHandlers(canvas, this.overlay, preview, captionContainer, captionInput, resolve, confirmBtn, cancelBtn);
    });
  }

  /**
   * Setup overlay element styles
   */
  private setupOverlayStyles(
    overlay: HTMLDivElement,
    preview: HTMLCanvasElement,
    instructions: HTMLDivElement,
    buttonContainer: HTMLDivElement
  ): void {
    overlay.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background: #000;
      z-index: 999999;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      cursor: crosshair;
      overflow: hidden;
    `;

    preview.style.cssText = `
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      max-width: 100vw;
      max-height: 100vh;
      object-fit: contain;
    `;

    instructions.style.cssText = `
      position: fixed;
      top: 20px;
      left: 50%;
      transform: translateX(-50%);
      color: white;
      font-size: 18px;
      text-align: center;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: rgba(0, 0, 0, 0.7);
      padding: 10px 20px;
      border-radius: 8px;
      z-index: 1000000;
      backdrop-filter: blur(4px);
    `;

    buttonContainer.style.cssText = `
      position: fixed;
      bottom: 30px;
      left: 50%;
      transform: translateX(-50%);
      display: flex;
      gap: 15px;
      z-index: 1000000;
    `;
  }

  /**
   * Create caption input container
   */
  private createCaptionInput(): { captionContainer: HTMLDivElement; captionInput: HTMLInputElement } {
    const captionContainer = document.createElement('div');
    captionContainer.style.cssText = `
      position: fixed;
      bottom: 80px;
      left: 50%;
      transform: translateX(-50%);
      display: none;
      z-index: 1000000;
      background: rgba(0, 0, 0, 0.8);
      padding: 15px;
      border-radius: 8px;
      backdrop-filter: blur(4px);
    `;

    const captionLabel = document.createElement('label');
    captionLabel.textContent = 'Caption (optional):';
    captionLabel.style.cssText = `
      display: block;
      color: white;
      margin-bottom: 8px;
      font-size: 14px;
    `;

    const captionInput = document.createElement('input');
    captionInput.type = 'text';
    captionInput.placeholder = 'Enter image caption...';
    captionInput.maxLength = 100;
    captionInput.style.cssText = `
      width: 300px;
      padding: 8px 12px;
      border: 1px solid #444;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.1);
      color: white;
      font-size: 14px;
    `;

    captionContainer.appendChild(captionLabel);
    captionContainer.appendChild(captionInput);

    return { captionContainer, captionInput };
  }

  /**
   * Create action buttons
   */
  private createButtons(): { confirmBtn: HTMLButtonElement; cancelBtn: HTMLButtonElement } {
    const confirmBtn = document.createElement('button');
    confirmBtn.textContent = '✓ Confirm';
    confirmBtn.style.cssText = `
      padding: 10px 20px;
      background: #25D366;
      color: white;
      border: none;
      border-radius: 6px;
      cursor: pointer;
      font-size: 14px;
      font-weight: 500;
      transition: background 0.2s;
    `;

    const cancelBtn = document.createElement('button');
    cancelBtn.textContent = '✕ Cancel';
    cancelBtn.style.cssText = `
      padding: 10px 20px;
      background: #dc3545;
      color: white;
      border: none;
      border-radius: 6px;
      cursor: pointer;
      font-size: 14px;
      font-weight: 500;
      transition: background 0.2s;
    `;

    return { confirmBtn, cancelBtn };
  }

  /**
   * Append all elements to overlay
   */
  private setupOverlayContent(
    overlay: HTMLDivElement,
    preview: HTMLCanvasElement,
    selectionBox: HTMLDivElement,
    instructions: HTMLDivElement,
    buttonContainer: HTMLDivElement,
    captionContainer: HTMLDivElement,
    confirmBtn: HTMLButtonElement,
    cancelBtn: HTMLButtonElement
  ): void {
    overlay.appendChild(preview);
    overlay.appendChild(selectionBox);
    overlay.appendChild(instructions);
    overlay.appendChild(captionContainer);
    buttonContainer.appendChild(confirmBtn);
    buttonContainer.appendChild(cancelBtn);
    overlay.appendChild(buttonContainer);
    document.body.appendChild(overlay);
  }

  /**
   * Setup all event handlers
   */
  private setupEventHandlers(
    originalCanvas: HTMLCanvasElement,
    overlay: HTMLDivElement,
    preview: HTMLCanvasElement,
    captionContainer: HTMLDivElement,
    captionInput: HTMLInputElement,
    resolve: (region: SelectedRegion | null) => void,
    confirmBtn: HTMLButtonElement,
    cancelBtn: HTMLButtonElement
  ): void {
    let isMouseDown = false;

    // Mouse down - start selection
    overlay.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return; // Only left click

      isMouseDown = true;
      this.isSelecting = true;
      this.startX = e.clientX;
      this.startY = e.clientY;

      // Hide caption when starting new selection
      captionContainer.style.display = 'none';
      this.selectionBox!.style.display = 'none';
    });

    // Mouse move - update selection box
    overlay.addEventListener('mousemove', (e) => {
      if (!this.isSelecting) return;

      const currentX = e.clientX;
      const currentY = e.clientY;

      // Calculate box dimensions
      const left = Math.min(this.startX, currentX);
      const top = Math.min(this.startY, currentY);
      const width = Math.abs(currentX - this.startX);
      const height = Math.abs(currentY - this.startY);

      // Update selection box
      this.selectionBox!.style.left = left + 'px';
      this.selectionBox!.style.top = top + 'px';
      this.selectionBox!.style.width = width + 'px';
      this.selectionBox!.style.height = height + 'px';
      this.selectionBox!.style.display = 'block';

      // Store selection for confirmation
      this.selectedRegion = {
        x: left / this.canvasScale,
        y: top / this.canvasScale,
        width: width / this.canvasScale,
        height: height / this.canvasScale
      };
    });

    // Mouse up - complete selection
    overlay.addEventListener('mouseup', (e) => {
      if (!this.isSelecting) return;

      this.isSelecting = false;
      isMouseDown = false;

      // Show caption input after selection
      if (this.selectedRegion && this.selectedRegion.width > 10 && this.selectedRegion.height > 10) {
        captionContainer.style.display = 'block';
        captionInput.focus();
      } else {
        // Selection too small, cancel it
        this.selectionBox!.style.display = 'none';
        this.selectedRegion = undefined;
      }
    });

    // Confirm button
    confirmBtn.addEventListener('click', () => {
      if (this.selectedRegion) {
        this.selectedRegion.caption = captionInput.value.trim();
        resolve(this.selectedRegion);
      }
      this.cleanup(overlay);
    });

    // Cancel button
    cancelBtn.addEventListener('click', () => {
      resolve(null);
      this.cleanup(overlay);
    });

    // Keyboard shortcuts
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        if (this.selectedRegion) {
          this.selectedRegion.caption = captionInput.value.trim();
          resolve(this.selectedRegion);
        }
        this.cleanup(overlay);
      } else if (e.key === 'Escape') {
        resolve(null);
        this.cleanup(overlay);
      }
    };

    overlay.addEventListener('keydown', handleKeyDown, true);
  }

  /**
   * Clean up overlay elements
   */
  private cleanup(overlay: HTMLDivElement): void {
    if (overlay.parentNode) {
      document.body.removeChild(overlay);
    }
    this.overlay = undefined;
    this.selectionBox = undefined;
  }
}
