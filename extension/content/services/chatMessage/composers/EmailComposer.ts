import { Singleton } from '../../../utils/Singleton';
import { debugLogger } from '../../../utils/debug';

/**
 * Email content structure
 */
export interface EmailContent {
  /** Email body text */
  text: string;
  /** List of attachments */
  attachments: Array<{
    name: string;
    data: string;
    type: string;
  }>;
}

/**
 * Email composition options
 */
export interface EmailComposeOptions {
  /** Email subject (default: "WhatsApp Message - {date}") */
  subject?: string;
  /** Whether to include attachment instructions */
  showAttachmentInfo?: boolean;
  /** Auto-close instructions modal after delay (ms) */
  autoCloseDelay?: number;
}

/**
 * EmailComposer - Handles email composition and client integration

Manages creation of emails with WhatsApp message content and media attachments.
*/
export class EmailComposer extends Singleton<EmailComposer> {
  constructor() {
    super();
  }

  /**
   * Compose and send email with content and attachments
   *
   * Opens the user's default email client with pre-filled subject and body.
   * Shows attachment handling instructions if media files are present.
   *
   * @param content - Email content with text and attachments
   * @param options - Optional composition settings
   */
  async composeEmail(content: EmailContent, options?: EmailComposeOptions): Promise<void> {
    const subject = options?.subject || this.generateSubject();
    const body = this.buildEmailBody(content, options?.showAttachmentInfo);

    // Open email client
    this.openEmailClient(subject, body);

    // Show attachment instructions if needed
    if (content.attachments.length > 0) {
      this.showAttachmentInstructions(content.attachments, options?.autoCloseDelay);
    }

    debugLogger.log('[EmailComposer] Email composed with', {
      subject,
      attachmentCount: content.attachments.length
    });
  }

  /**
   * Generate email subject with current date
   *
   * @returns Formatted subject line
   */
  private generateSubject(): string {
    return `WhatsApp Message - ${new Date().toLocaleDateString()}`;
  }

  /**
   * Build email body with content and attachment info
   *
   * @param content - Email content
   * @param includeAttachmentInfo - Whether to list attachments
   * @returns Formatted email body
   */
  private buildEmailBody(content: EmailContent, includeAttachmentInfo = true): string {
    let body = content.text || 'WhatsApp message content';

    // Add attachment information if requested
    if (includeAttachmentInfo && content.attachments.length > 0) {
      body += '\n\nAttachments (' + content.attachments.length + '):\n';
      content.attachments.forEach((attachment, index) => {
        body += `${index + 1}. ${attachment.name} (${attachment.type})\n`;
      });
      body += '\nNote: Due to browser limitations, attachments cannot be automatically added. Please save the media files separately and attach them manually.';
    }

    return body;
  }

  /**
   * Open default email client with mailto link
   *
   * @param subject - Email subject
   * @param body - Email body
   */
  private openEmailClient(subject: string, body: string): void {
    const mailtoUrl = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    window.open(mailtoUrl, '_blank');
    debugLogger.log('[EmailComposer] Email client opened');
  }

  /**
   * Show modal with attachment handling instructions
   *
   * @param attachments - List of attachments
   * @param autoCloseDelay - Auto-close modal after delay (ms)
   */
  private showAttachmentInstructions(attachments: Array<{
    name: string;
    data: string;
    type: string;
  }>, autoCloseDelay = 10000): void {
    const modal = this.createAttachmentModal(attachments);
    document.body.appendChild(modal);

    // Setup close handlers
    this.setupModalCloseHandlers(modal, autoCloseDelay);

    debugLogger.log('[EmailComposer] Attachment instructions shown', {
      attachmentCount: attachments.length,
      autoCloseDelay
    });
  }

  /**
   * Create attachment instructions modal
   *
   * @param attachments - List of attachments
   * @returns Modal element
   */
  private createAttachmentModal(attachments: Array<{
    name: string;
    data: string;
    type: string;
  }>): HTMLElement {
    // Modal overlay
    const modal = document.createElement('div');
    modal.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: rgba(0,0,0,0.5);
      z-index: 2147483647;
      display: flex;
      align-items: center;
      justify-content: center;
    `;

    // Content container
    const content = document.createElement('div');
    content.style.cssText = `
      background: white;
      padding: 20px;
      border-radius: 10px;
      max-width: 500px;
      max-height: 80vh;
      overflow-y: auto;
      box-shadow: 0 10px 30px rgba(0,0,0,0.3);
    `;

    // Title
    const title = document.createElement('h3');
    title.textContent = 'Attachment Instructions';
    title.style.cssText = 'margin-top: 0; color: #333;';
    content.appendChild(title);

    // Instructions text
    const instructions = document.createElement('p');
    instructions.textContent = 'The email client has been opened with the message content. Due to browser security limitations, attachments cannot be automatically added. Please follow these steps:';
    instructions.style.cssText = 'color: #666; margin-bottom: 15px;';
    content.appendChild(instructions);

    // Steps container
    const stepsDiv = document.createElement('div');
    stepsDiv.style.cssText = `
      background: #f8f9fa;
      padding: 15px;
      border-radius: 5px;
      margin-bottom: 15px;
    `;

    const stepsList = document.createElement('ol');
    stepsList.style.cssText = 'margin: 0; padding-left: 20px; color: #495057;';

    const steps = [
      'Right-click on each media file in the WhatsApp message',
      'Select "Save image/video/audio as..."',
      'Save the files to your computer',
      'Attach them to your email manually'
    ];

    steps.forEach(step => {
      const li = document.createElement('li');
      li.textContent = step;
      stepsList.appendChild(li);
    });

    stepsDiv.appendChild(stepsList);
    content.appendChild(stepsDiv);

    // Attachments list
    const attachmentInfo = document.createElement('p');
    attachmentInfo.style.cssText = 'color: #666; font-size: 14px; margin-bottom: 20px;';

    const strong = document.createElement('strong');
    strong.textContent = `Attachments found (${attachments.length}):`;
    attachmentInfo.appendChild(strong);
    attachmentInfo.appendChild(document.createElement('br'));

    attachments.forEach(att => {
      const attDiv = document.createElement('div');
      attDiv.textContent = `• ${att.name}`;
      attachmentInfo.appendChild(attDiv);
    });

    content.appendChild(attachmentInfo);

    // Close button
    const closeBtn = document.createElement('button');
    closeBtn.id = 'close-attachment-modal';
    closeBtn.textContent = 'Got it!';
    closeBtn.style.cssText = `
      background: #25D366;
      color: white;
      border: none;
      padding: 10px 20px;
      border-radius: 5px;
      cursor: pointer;
      float: right;
    `;

    content.appendChild(closeBtn);

    // Clear float
    const clearDiv = document.createElement('div');
    clearDiv.style.cssText = 'clear: both;';
    content.appendChild(clearDiv);

    modal.appendChild(content);

    return modal;
  }

  /**
   * Setup modal close handlers
   *
   * @param modal - Modal element
   * @param autoCloseDelay - Auto-close delay (ms)
   */
  private setupModalCloseHandlers(modal: HTMLElement, autoCloseDelay: number): void {
    const closeBtn = modal.querySelector('#close-attachment-modal');
    const closeModal = () => {
      if (modal.parentNode) {
        document.body.removeChild(modal);
      }
      debugLogger.log('[EmailComposer] Attachment modal closed');
    };

    // Close on button click
    closeBtn?.addEventListener('click', closeModal);

    // Close on backdrop click
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        closeModal();
      }
    });

    // Auto-close after delay
    if (autoCloseDelay > 0) {
      setTimeout(closeModal, autoCloseDelay);
    }
  }

  /**
   * Validate email content
   *
   * @param content - Content to validate
   * @returns Whether content is valid
   */
  validateContent(content: EmailContent): boolean {
    if (!content.text && content.attachments.length === 0) {
      debugLogger.warn('[EmailComposer] Invalid content: no text or attachments');
      return false;
    }
    return true;
  }

  /**
   * Format email content for preview
   *
   * @param content - Email content
   * @returns Formatted preview string
   */
  formatPreview(content: EmailContent): string {
    let preview = `Subject: ${this.generateSubject()}\n\n`;
    preview += `Body:\n${content.text}\n`;

    if (content.attachments.length > 0) {
      preview += `\nAttachments: ${content.attachments.length}\n`;
      content.attachments.forEach((att, index) => {
        preview += `  ${index + 1}. ${att.name}\n`;
      });
    }

    return preview;
  }

  /**
   * Get attachment count summary
   *
   * @param content - Email content
   * @returns Summary string
   */
  getAttachmentSummary(content: EmailContent): string {
    const count = content.attachments.length;
    if (count === 0) {
      return 'No attachments';
    }

    const byType = content.attachments.reduce((acc, att) => {
      const type = att.type.split('/')[0] || 'unknown';
      acc[type] = (acc[type] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    const typeSummary = Object.entries(byType)
      .map(([type, count]) => `${count} ${type}`)
      .join(', ');

    return `${count} attachment(s) (${typeSummary})`;
  }
}
