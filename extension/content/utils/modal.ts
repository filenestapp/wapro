/**
 * Modal utility for creating and managing modal dialogs
 */
export class ModalUtils {
  /**
   * Create a base modal structure
   */
  static createModal(): HTMLElement {
    const modal = document.createElement('div');
    modal.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: rgba(0,0,0,0.5);
      z-index: 2147483646; /* a toast is one above */
      display: flex;
      align-items: center;
      justify-content: center;
    `;
    return modal;
  }

  /**
   * Create modal content container
   */
  static createModalContent(maxWidth: string = '800px'): HTMLElement {
    const content = document.createElement('div');
    content.style.cssText = `
      background: white;
      padding: 20px;
      border-radius: 10px;
      max-width: ${maxWidth};
      width: 90vw;
      max-height: 80vh;
      overflow-y: auto;
      box-shadow: 0 10px 30px rgba(0,0,0,0.3);
      z-index: 1;
      position: relative;
    `;
    return content;
  }

  /**
   * Create modal header with title and close button
   */
  static createModalHeader(title: string, onClose: () => void): HTMLElement {
    const headerDiv = document.createElement('div');
    headerDiv.style.cssText = `
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 15px;
      border-bottom: 1px solid #eee;
      padding-bottom: 10px;
    `;

    const titleElement = document.createElement('h3');
    titleElement.style.cssText = 'margin: 0; color: #333; font-size: 18px;';
    titleElement.textContent = title;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.style.cssText = `
      background: none;
      border: none;
      font-size: 24px;
      cursor: pointer;
      color: #666;
      padding: 0;
      width: 30px;
      height: 30px;
      display: flex;
      align-items: center;
      justify-content: center;
    `;
    closeBtn.addEventListener('click', onClose);

    headerDiv.appendChild(titleElement);
    headerDiv.appendChild(closeBtn);

    return headerDiv;
  }

  /**
   * Create a text area for editable content
   */
  static createTextArea(value: string = '', placeholder: string = ''): HTMLTextAreaElement {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.placeholder = placeholder;
    textarea.style.cssText = `
      width: 100%;
      min-height: 150px;
      max-height: 300px;
      padding: 10px;
      border: 1px solid #ddd;
      border-radius: 5px;
      font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
      font-size: 14px;
      line-height: 1.5;
      color: #333;
      resize: vertical;
      box-sizing: border-box;
    `;
    return textarea;
  }

  /**
   * Create a result display area
   */
  static createResultDisplay(data: string): HTMLElement {
    const resultDiv = document.createElement('div');
    resultDiv.style.cssText = `
      background: #f8f9fa;
      border: 1px solid #e9ecef;
      border-radius: 5px;
      padding: 15px;
      margin-bottom: 15px;
      max-height: 300px;
      overflow-y: auto;
      font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
      line-height: 1.5;
      color: #333;
    `;
    resultDiv.textContent = data;
    return resultDiv;
  }

  /**
   * Create button container
   */
  static createButtonContainer(): HTMLElement {
    const container = document.createElement('div');
    container.style.cssText = `
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      flex-wrap: wrap;
    `;
    return container;
  }

  /**
   * Create a styled button
   */
  static createButton(text: string, onClick: () => void, options?: {
    primary?: boolean;
    disabled?: boolean;
    backgroundColor?: string;
  }): HTMLButtonElement {
    const button = document.createElement('button');
    button.textContent = text;
    button.disabled = options?.disabled || false;

    const isPrimary = options?.primary !== false;
    button.style.cssText = `
      padding: 10px 24px;
      border: none;
      border-radius: 5px;
      background: ${options?.backgroundColor || (isPrimary ? '#5B3BEA' : '#6c757d')};
      color: white;
      cursor: ${options?.disabled ? 'not-allowed' : 'pointer'};
      font-size: 14px;
      font-weight: 500;
      transition: background 0.2s ease;
      opacity: ${options?.disabled ? '0.5' : '1'};
    `;

    if (!options?.disabled) {
      button.addEventListener('click', onClick);

      // Add hover effect
      button.addEventListener('mouseenter', () => {
        button.style.background = isPrimary ? '#4A2BC9' : '#5a6268';
      });
      button.addEventListener('mouseleave', () => {
        button.style.background = options?.backgroundColor || (isPrimary ? '#5B3BEA' : '#6c757d');
      });
    }

    return button;
  }

  /**
   * Show modal and add to document body
   */
  static showModal(modal: HTMLElement, onClose?: () => void): void {
    // Close on background click
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        if (document.body.contains(modal)) {
          document.body.removeChild(modal);
        }
        onClose?.();
      }
    });

    document.body.appendChild(modal);
  }

  /**
   * Close and remove modal
   */
  static closeModal(modal: HTMLElement): void {
    if (document.body.contains(modal)) {
      document.body.removeChild(modal);
    }
  }

  /**
   * Create a select dropdown
   */
  static createSelect(options: { value: string; label: string }[], onChange: (value: string) => void): { select: HTMLSelectElement; container: HTMLElement } {
    const container = document.createElement('div');
    container.style.cssText = `
      margin-bottom: 15px;
    `;

    const select = document.createElement('select') as HTMLSelectElement;
    select.style.cssText = `
      width: 100%;
      p-2 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-wa-green focus:border-transparent dark:bg-gray-600 dark:text-gray-100
      padding: 10px;
      font-size: 14px;
      border: 1px solid #ddd;
      border-radius: 5px;
      background: white;
      cursor: pointer;
    `;

    options.forEach(option => {
      const optionElement = document.createElement('option');
      optionElement.value = option.value;
      optionElement.textContent = option.label;
      select.appendChild(optionElement);
    });

    select.addEventListener('change', (e) => {
      onChange((e.target as HTMLSelectElement).value);
    });

    container.appendChild(select);

    return { select, container };
  }

  /**
   * Format result data for display
   */
  static formatResultData(data: any): string {
    if (!data) return '';

    if (typeof data === 'string') {
      return data;
    }

    if (typeof data === 'object') {
      try {
        return JSON.stringify(data, null, 2);
      } catch (error) {
        return String(data);
      }
    }

    return String(data);
  }
}
