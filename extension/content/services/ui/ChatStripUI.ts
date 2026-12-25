import { Singleton } from '../../utils/Singleton';
import { debugLogger } from '../../utils/debug';
import { postMessageToWindow } from '../../utils/utils';
import { toast } from '../../utils/toastUtils';
import { createWAProMark, ensureWAProUI } from '../../utils/waProUI';
import { CustomData } from '../../../src/types/whatsapp';
import { t } from '../i18nService';
import { contractText, getContractStatus, isContractUrgent } from './contractStatus';
import { MainUI } from './MainUI';
import { ChatCompanionUI } from '../chatCompanion/ChatCompanionUI';

const STRIP_ID = 'wa-pro-chat-strip';
const KEEP_ALIVE_MS = 1500;
const MAX_VISIBLE_TAGS = 3;

/**
 * The WA Pro strip under WhatsApp's chat header, with the auto-reply switch. While the
 * companion is collapsed it is its short form: tags, next reminder, contract and plugin
 * data. It leaves WhatsApp's own header untouched.
 */
export class ChatStripUI extends Singleton<ChatStripUI> {
  private chatId = '';
  private customData?: CustomData;
  private strip: HTMLDivElement | null = null;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private showAIAnalysis = true;

  constructor() {
    super();
    ChatCompanionUI.getInstance().onChange(() => {
      if (this.chatId) this.render();
    });
  }

  public mount(chatId: string, customData: CustomData | undefined): void {
    ensureWAProUI();
    this.chatId = chatId;
    this.customData = customData;
    this.render();
    if (!this.keepAliveTimer) {
      this.keepAliveTimer = setInterval(() => this.keepAlive(), KEEP_ALIVE_MS);
    }
  }

  public unmount(): void {
    this.chatId = '';
    this.customData = undefined;
    this.strip?.remove();
    this.strip = null;
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  /** The open chat is another one. The strip comes back with the data of that one. */
  public leave(chatId: string): void {
    if (this.chatId && this.chatId !== chatId) this.unmount();
  }

  public setShowAIAnalysis(show: boolean): void {
    if (this.showAIAnalysis === show) return;
    this.showAIAnalysis = show;
    if (this.chatId) this.render();
  }

  public updateLanguageUI(): void {
    if (this.chatId) this.render();
  }

  /** The element plugin badges are placed in, if the strip is mounted. */
  public getPluginContainer(): HTMLElement | null {
    return this.strip?.querySelector('.wa-plugins-container') as HTMLElement | null;
  }

  private findHeader(): HTMLElement | null {
    return document.querySelector('#main header') as HTMLElement | null;
  }

  private keepAlive(): void {
    if (!this.chatId) return;
    const header = this.findHeader();
    if (!header) return;
    if (this.strip?.isConnected && header.parentNode?.contains(this.strip)) return;
    // WhatsApp re-rendered the chat. render() moves the existing plugin
    // badges into the new strip, so they don't need to be fetched again.
    debugLogger.log('[ChatStrip] Strip lost after WhatsApp re-render, mounting again');
    this.render();
  }

  private render(): void {
    // The companion hears first that the chat has changed.
    if (!ChatCompanionUI.getInstance().isAbout(this.chatId)) {
      this.unmount();
      return;
    }
    const header = this.findHeader();
    if (!header || !header.parentNode) {
      debugLogger.log('[ChatStrip] Chat header not found');
      return;
    }

    // Keep plugin badges that are already in place when re-rendering in the same chat.
    const previousPlugins = this.getPluginContainer();
    const hadFocus = document.activeElement?.classList.contains('wa-pro-strip-customer');
    document.getElementById(STRIP_ID)?.remove();

    const strip = document.createElement('div');
    strip.id = STRIP_ID;
    strip.className = 'wa-pro-strip';
    strip.setAttribute('role', 'region');
    strip.setAttribute('aria-label', t('stripLabel'));

    const left = document.createElement('div');
    left.className = 'wa-pro-strip-left';

    left.appendChild(createWAProMark());

    // The open companion shows the customer itself.
    const companion = ChatCompanionUI.getInstance();
    if (!companion.isOpen()) {
      const tags = (companion.getTags(this.chatId) || this.customData?.customTags || []).filter((tag) => !!tag && !!String(tag).trim());
      tags.slice(0, MAX_VISIBLE_TAGS).forEach((tag) => {
        const chip = document.createElement('span');
        chip.className = 'wa-pro-chip';
        chip.textContent = String(tag);
        left.appendChild(chip);
      });
      if (tags.length > MAX_VISIBLE_TAGS) {
        const more = document.createElement('span');
        more.className = 'wa-pro-chip';
        more.textContent = `+${tags.length - MAX_VISIBLE_TAGS}`;
        more.title = tags.slice(MAX_VISIBLE_TAGS).join(', ');
        left.appendChild(more);
      }

      if (companion.isAvailable(this.chatId)) {
        const customerBtn = document.createElement('button');
        customerBtn.type = 'button';
        customerBtn.className = 'wa-pro-text-btn wa-pro-strip-customer';
        customerBtn.textContent = t('companionTitle');
        customerBtn.addEventListener('click', () => companion.open());
        left.appendChild(customerBtn);
      }

      const next = companion.getNextFollowUp(this.chatId);
      if (next) {
        const followUp = document.createElement('span');
        followUp.className = 'wa-pro-meta';
        followUp.classList.toggle('is-urgent', next.late);
        followUp.textContent = t('stripFollowUp').replace('{0}', () => next.text);
        left.appendChild(followUp);
      }
    }

    const status = getContractStatus(this.customData?.ced);
    if (status.kind !== 'none' && !companion.isOpen()) {
      const sep = document.createElement('span');
      sep.className = 'wa-pro-sep';
      sep.textContent = '·';
      sep.setAttribute('aria-hidden', 'true');
      left.appendChild(sep);
      const contract = document.createElement('span');
      contract.className = 'wa-pro-meta';
      contract.classList.toggle('is-urgent', isContractUrgent(status));
      contract.textContent = contractText(status);
      left.appendChild(contract);
    }

    const plugins = previousPlugins || document.createElement('div');
    plugins.className = 'wa-plugins-container';
    plugins.hidden = companion.isOpen();
    left.appendChild(plugins);

    const right = document.createElement('div');
    right.className = 'wa-pro-strip-right';

    if (this.showAIAnalysis) {
      const analysisBtn = document.createElement('button');
      analysisBtn.type = 'button';
      analysisBtn.className = 'wa-pro-text-btn';
      analysisBtn.textContent = t('stripAiAnalysis');
      analysisBtn.addEventListener('click', () => this.openAnalysis());
      right.appendChild(analysisBtn);
    }

    right.appendChild(MainUI.getInstance().getAutoReplySwitch());

    strip.appendChild(left);
    strip.appendChild(right);
    header.insertAdjacentElement('afterend', strip);
    this.strip = strip;
    if (hadFocus) strip.querySelector<HTMLElement>('.wa-pro-strip-customer')?.focus();
  }

  private openAnalysis(): void {
    if (!this.chatId) {
      toast.error(t('pleaseSelectChatFirst'));
      return;
    }
    try {
      sessionStorage.setItem('aiAnalysisSelectedContact', this.chatId);
    } catch (error) {
      debugLogger.warn('[ChatStrip] Failed to store contact for AI analysis', error);
    }
    postMessageToWindow({
      type: 'OPEN_AI_ANALYSIS',
      payload: { contactId: this.chatId, customData: this.customData }
    });
  }
}
