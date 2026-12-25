import { Singleton } from '../../../utils/Singleton';
import { debugLogger } from '../../../utils/debug';
import { toast } from '../../../utils/toastUtils';
import { showLoadingOnButton, clearLoadingFromButton } from '../../../utils/buttonLoading';
import { postMessageToWindow } from '../../../utils/utils';
import { t } from '../../i18nService';
import { sendText } from '../../../utils/sendText';
import { confirmOpenChat } from '../../../utils/openChat';

/**
 * Knowledge base entry interface
 */
export interface KnowledgeEntry {
  title: string;
  answer: string;
  [key: string]: any;
}

/**
 * Knowledge entries response interface
 */
export interface KnowledgeEntriesResponse {
  knowledgeEntries: KnowledgeEntry[];
}

/**
 * A reply that runs a flow holds the ID of the flow as its answer. That must never get into a chat. A reply that was
 * changed from a flow to a text can still have the ID of the former flow beside its text.
 */
export const isTextReply = (entry: KnowledgeEntry): boolean => {
  const type = entry.answerType || entry.type;
  return type ? type === 'text' && (!entry.workflowId || entry.answer !== entry.workflowId) : !entry.workflowId;
};

export async function applyQuickReplySelection(
  waPro: any,
  chatId: string,
  message: string,
  directReply: boolean,
): Promise<void> {
  if (directReply) {
    if (await sendText(waPro, chatId, message) === 'unsure') toast.error(t('companionReplyUnsure'));
    return;
  }

  if (await waPro.setInputText(message, chatId) === null) throw new Error('The text was not filled in');
}

/**
 * QuickReplyManager - Manages quick reply popup and knowledge base functionality

Handles:
- Quick reply popup creation and display
- Knowledge base entries retrieval from iframe
- Entry search and filtering
- Sending quick reply messages
*/
export class QuickReplyManager extends Singleton<QuickReplyManager> {
  private waPro?: any;

  constructor() {
    super();
  }

  /**
   * Initialize manager. Which chat is open it asks WhatsApp each time: the panel tells it later, or never.
   */
  initialize(waPro: any): void {
    this.waPro = waPro;
  }

  /**
   * Get knowledge base entries from iframe via postMessage
   *
   * @returns Promise resolving to knowledge entries response
   */
  async getKnowledgeEntriesFromIframe(): Promise<KnowledgeEntriesResponse> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Timeout waiting for knowledge base data'));
      }, 10000);

      const requestId = postMessageToWindow({
        type: 'KNOWLEDGE_ENTRIES_REQUEST',
        payload: {}
      });

      // Listen for response from iframe
      const handleMessage = (event: MessageEvent) => {
        if (event.data.type === 'KNOWLEDGE_ENTRIES_RESPONSE' && event.data.requestId === requestId) {
          clearTimeout(timeout);
          window.removeEventListener('message', handleMessage);
          resolve(event.data.payload || []);
        }
      };

      window.addEventListener('message', handleMessage);
    });
  }

  /**
   * Show quick reply popup with knowledge base entries
   *
   * @param button - Button element for loading state
   */
  async showQuickReplyPopup(button: HTMLElement): Promise<void> {
    try {
      showLoadingOnButton(button);

      // Get knowledge base entries from iframe
      const knowledge = await this.getKnowledgeEntriesFromIframe();
      const allKnowledgeEntries = knowledge?.knowledgeEntries || [];

      const knowledgeEntries = allKnowledgeEntries.filter(isTextReply);

      if (knowledgeEntries.length === 0) {
        toast.warning(t('quickReplyNone'));
        return;
      }

      // The chat the user sees behind the list. A reply is only for this one.
      const chatId = await confirmOpenChat(this.waPro);
      if (!chatId) return;

      // Create popup overlay
      const overlay = this.createOverlay();
      const popup = this.createPopup();

      // Add popup animation keyframes
      this.addPopupStyles();

      // Create popup components
      const header = this.createHeader();
      const searchContainer = this.createSearchContainer();
      const directReplyContainer = this.createDirectReplyContainer();
      const directReplyCheckbox = directReplyContainer.querySelector('input[type="checkbox"]') as HTMLInputElement;

      // Find and setup close button click handler
      const closeBtn = header.querySelector('button') as HTMLButtonElement;
      if (closeBtn) {
        closeBtn.onclick = (e) => {
          e.stopPropagation();
          document.body.removeChild(overlay);
        };
      }
      const entriesContainer = this.createEntriesContainer();

      // Create search input
      const searchInput = this.createSearchInput();
      searchContainer.appendChild(searchInput);

      // Function to render entries
      const renderEntries = (entries: KnowledgeEntry[]) => {
        this.renderEntries(entriesContainer, entries, overlay, chatId, () => directReplyCheckbox.checked);
      };

      // Initial render
      renderEntries(knowledgeEntries);

      // Search functionality
      searchInput.oninput = (e) => {
        const searchTerm = (e.target as HTMLInputElement).value.toLowerCase();
        const filteredEntries = knowledgeEntries.filter((entry: KnowledgeEntry) =>
          entry.title.toLowerCase().includes(searchTerm) ||
          entry.answer.toLowerCase().includes(searchTerm)
        );
        renderEntries(filteredEntries);
      };

      // Assemble popup
      popup.appendChild(header);
      popup.appendChild(searchContainer);
      popup.appendChild(directReplyContainer);
      popup.appendChild(entriesContainer);
      overlay.appendChild(popup);
      document.body.appendChild(overlay);

      // Close popup when clicking overlay
      overlay.onclick = (e) => {
        if (e.target === overlay) {
          document.body.removeChild(overlay);
        }
      };

      // Focus search input
      setTimeout(() => searchInput.focus(), 100);

    } catch (error) {
      clearLoadingFromButton(button);
      debugLogger.error('Error showing quick reply popup:', error);
      toast.error(t('quickReplyLoadFailed'));
    } finally {
      clearLoadingFromButton(button);
    }
  }

  /**
   * Apply quick reply to the open chat, either by sending directly or by filling the compose box.
   *
   * @param message - Message text to apply
   * @param directReply - Whether to send immediately
   * @param chosenIn - The chat in which the user chose it. Nothing happens if another one is open now.
   */
  async applyQuickReply(message: string, directReply: boolean, chosenIn?: string): Promise<void> {
    try {
      if (!this.waPro) {
        debugLogger.error('WAPro service not available');
        toast.error(t('whatsappUnavailable'));
        return;
      }

      const chatId = await confirmOpenChat(this.waPro, chosenIn);
      if (!chatId) return;

      await applyQuickReplySelection(this.waPro, chatId, message, directReply);

    } catch (error) {
      debugLogger.error('Error sending quick reply:', error);
      toast.error(directReply ? t('quickReplySendFailed') : t('quickReplySetFailed'));
    }
  }

  /**
   * Create popup overlay element
   *
   * @returns Overlay HTMLElement
   */
  private createOverlay(): HTMLElement {
    const overlay = document.createElement('div');
    overlay.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background: rgba(0, 0, 0, 0.5);
      z-index: 999999;
      display: flex;
      align-items: center;
      justify-content: center;
      backdrop-filter: blur(4px);
    `;
    return overlay;
  }

  /**
   * Create popup container element
   *
   * @returns Popup HTMLElement
   */
  private createPopup(): HTMLElement {
    const popup = document.createElement('div');
    popup.style.cssText = `
      background: white;
      border-radius: 12px;
      max-width: 600px;
      max-height: 80vh;
      width: 90vw;
      box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      animation: popupSlideIn 0.3s ease-out;
    `;
    return popup;
  }

  /**
   * Add popup animation styles to document head
   */
  private addPopupStyles(): void {
    if (!document.getElementById('quick-reply-styles')) {
      const style = document.createElement('style');
      style.id = 'quick-reply-styles';
      style.textContent = `
        @keyframes popupSlideIn {
          from {
            opacity: 0;
            transform: scale(0.9) translateY(-20px);
          }
          to {
            opacity: 1;
            transform: scale(1) translateY(0);
          }
        }
        .quick-reply-entry:hover {
          background: #f8f9fa;
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
        }
        .quick-reply-entry {
          transition: all 0.2s ease;
        }
      `;
      document.head.appendChild(style);
    }
  }

  /**
   * Create popup header element
   *
   * @returns Header HTMLElement
   */
  private createHeader(): HTMLElement {
    const header = document.createElement('div');
    header.style.cssText = `
      padding: 20px;
      border-bottom: 1px solid #e9ecef;
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #f8f9fa;
    `;

    const title = document.createElement('h3');
    title.style.cssText = `
      margin: 0;
      font-size: 18px;
      font-weight: 600;
      color: #333;
      display: flex;
      align-items: center;
      gap: 8px;
    `;
    title.innerHTML = `
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
        <path d="M9 9h6"/>
        <path d="M9 13h3"/>
      </svg>
    `;
    title.append(t('quickReplyTitle'));

    const closeBtn = document.createElement('button');
    closeBtn.innerHTML = '✕';
    closeBtn.style.cssText = `
      background: none;
      border: none;
      font-size: 20px;
      color: #666;
      cursor: pointer;
      width: 30px;
      height: 30px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background 0.2s;
    `;
    closeBtn.onmouseover = () => { closeBtn.style.background = '#f0f0f0'; };
    closeBtn.onmouseout = () => { closeBtn.style.background = 'none'; };

    header.appendChild(title);
    header.appendChild(closeBtn);

    return header;
  }

  /**
   * Create search container element
   *
   * @returns Search container HTMLElement
   */
  private createSearchContainer(): HTMLElement {
    const searchContainer = document.createElement('div');
    searchContainer.style.cssText = `
      padding: 15px;
      border-bottom: 1px solid #e9ecef;
    `;
    return searchContainer;
  }

  /**
   * Create direct reply toggle. It is off by default so clicking an entry fills the input first.
   *
   * @returns Direct reply toggle container
   */
  private createDirectReplyContainer(): HTMLElement {
    const container = document.createElement('label');
    container.style.cssText = `
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 12px 15px;
      border-bottom: 1px solid #e9ecef;
      color: #475569;
      font-size: 13px;
      cursor: pointer;
      user-select: none;
      background: #fff;
    `;

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = false;
    checkbox.style.cssText = `
      width: 16px;
      height: 16px;
      cursor: pointer;
      accent-color: #FF6B35;
    `;

    const text = document.createElement('span');
    text.textContent = t('quickReplySendNow');

    container.appendChild(checkbox);
    container.appendChild(text);
    return container;
  }

  /**
   * Create search input element
   *
   * @returns Search input HTMLElement
   */
  private createSearchInput(): HTMLElement {
    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.placeholder = t('quickReplySearch');
    searchInput.style.cssText = `
      width: 100%;
      padding: 10px 0px 10px 3px;
      border: 1px solid #ddd;
      border-radius: 8px;
      font-size: 14px;
      outline: none;
      transition: border-color 0.2s;
    `;
    searchInput.onfocus = () => { searchInput.style.borderColor = '#FF6B35'; };
    searchInput.onblur = () => { searchInput.style.borderColor = '#ddd'; };

    return searchInput;
  }

  /**
   * Create entries container element
   *
   * @returns Entries container HTMLElement
   */
  private createEntriesContainer(): HTMLElement {
    const entriesContainer = document.createElement('div');
    entriesContainer.style.cssText = `
      flex: 1;
      overflow-y: auto;
      max-height: 400px;
      padding: 10px;
    `;
    return entriesContainer;
  }

  /**
   * Render knowledge base entries to container
   *
   * @param container - Container element
   * @param entries - Knowledge entries to render
   * @param overlay - Overlay element for close functionality
   */
  private renderEntries(
    container: HTMLElement,
    entries: KnowledgeEntry[],
    overlay: HTMLElement,
    chatId: string,
    shouldDirectReply: () => boolean,
  ): void {
    container.innerHTML = '';

    if (entries.length === 0) {
      const noResults = document.createElement('div');
      noResults.style.cssText = `
        text-align: center;
        padding: 40px 20px;
        color: #666;
        font-style: italic;
      `;
      noResults.textContent = t('quickReplyNoMatch');
      container.appendChild(noResults);
      return;
    }

    entries.forEach((entry: KnowledgeEntry) => {
      const entryDiv = document.createElement('div');
      entryDiv.className = 'quick-reply-entry';
      entryDiv.style.cssText = `
        padding: 15px;
        margin-left: 5px;
        border: 1px solid #e9ecef;
        border-radius: 8px;
        cursor: pointer;
        background: white;
      `;

      const entryTitle = document.createElement('div');
      entryTitle.style.cssText = `
        font-weight: 600;
        color: #333;
        margin-bottom: 8px;
        font-size: 14px;
      `;
      entryTitle.textContent = entry.title;

      const entryAnswer = document.createElement('div');
      entryAnswer.style.cssText = `
        color: #666;
        font-size: 13px;
        line-height: 1.4;
        max-height: 60px;
        overflow: hidden;
        text-overflow: ellipsis;
        display: -webkit-box;
        -webkit-line-clamp: 3;
        -webkit-box-orient: vertical;
      `;
      entryAnswer.textContent = entry.answer;

      entryDiv.appendChild(entryTitle);
      entryDiv.appendChild(entryAnswer);

      // Click handler to either fill input or send immediately based on the popup toggle.
      entryDiv.onclick = () => {
        this.applyQuickReply(entry.answer, shouldDirectReply(), chatId);
        document.body.removeChild(overlay);
      };

      container.appendChild(entryDiv);
    });
  }
}
