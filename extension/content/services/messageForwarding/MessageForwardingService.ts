import { Singleton } from '../../utils/Singleton';
import { debugLogger } from '../../utils/debug';
import { ApiProxyService } from '../ApiProxyService';
import { watchPanel } from '../panelCover';
import { t } from '../i18nService';
import { ERROR_TOAST_MIN_DURATION_MS, toast } from '../../utils/toastUtils';
import {
  getMatchingForwardRules,
  normalizeMessageForwardRules,
  type ForwardableMessage,
  type MessageForwardRule,
} from '../../../src/services/messageForwardingMatcher';

/** A rule that keeps failing tells it once in this time, not with every message. */
const FAILURE_NOTICE_PAUSE_MS = 10 * 60_000;

export class MessageForwardingService extends Singleton<MessageForwardingService> {
  private waPro?: any;
  private forwardedKeys = new Set<string>();
  private readonly maxForwardedKeys = 500;
  /** When the user was last told this about a rule. */
  private readonly failureNotices = new Map<string, number>();

  /** The notices on the page now. A new one replaces the old one there, so it repeats them. */
  private shownFailures: Array<{ at: number; text: string }> = [];

  initialize(waPro: any, _currentUser?: any): void {
    this.waPro = waPro;
  }

  async handleNewMessage(message: ForwardableMessage): Promise<void> {
    if (!this.waPro?.forwardMessages) {
      debugLogger.warn('[MessageForwarding] WAPro forwardMessages is not available');
      return;
    }

    const messageId = message.serialized || message.id;
    if (!messageId) {
      debugLogger.warn('[MessageForwarding] New message has no serializable id, skipping', message);
      return;
    }

    const stopped = watchPanel();
    const rules = await this.loadRulesFromIframe();
    const matchingRules = getMatchingForwardRules(message, rules);
    if (matchingRules.length === 0) return;

    for (const rule of matchingRules) {
      if (stopped()) return;
      const dedupeKey = `${rule.targetChatId}:${messageId}`;
      if (this.forwardedKeys.has(dedupeKey)) {
        continue;
      }
      this.forwardedKeys.add(dedupeKey);
      this.trimForwardedKeys();

      try {
        debugLogger.log('[MessageForwarding] Forwarding message', {
          ruleId: rule.id,
          sourceChatId: rule.sourceChatId,
          targetChatId: rule.targetChatId,
          messageId,
        });
        const result = await this.waPro.forwardMessages(rule.targetChatId, [messageId], {
          displayCaptionText: true,
        });
        // WA-JS lists the failures. Each invocation here forwards exactly one message.
        if (Array.isArray(result) && result.length === 0) continue;
        const failed = Array.isArray(result) ? result.length === 1 : result?.outcome === 'failed';
        if (failed) this.forwardedKeys.delete(dedupeKey);
        this.tellFailure(rule, failed ? 'forwardFailed' : 'forwardUnsure');
      } catch (error) {
        debugLogger.error('[MessageForwarding] Forwarding was not confirmed:', error);
        this.tellFailure(rule, 'forwardUnsure');
      }
    }
  }

  private tellFailure(rule: MessageForwardRule, text: string): void {
    const now = Date.now();
    const key = `${text}:${rule.id}`;
    const told = this.failureNotices.get(key);
    if (told !== undefined && now - told < FAILURE_NOTICE_PAUSE_MS) return;
    this.failureNotices.set(key, now);
    this.shownFailures = [
      ...this.shownFailures.filter(({ at }) => now - at < ERROR_TOAST_MIN_DURATION_MS),
      { at: now, text: t(text).replace('{0}', () => rule.name) },
    ];
    toast.error(this.shownFailures.map(failure => failure.text).join('\n'));
  }

  private async loadRulesFromIframe(): Promise<MessageForwardRule[]> {
    try {
      const response = await ApiProxyService.getInstance().sendToIframe({
        type: 'MESSAGE_FORWARD_RULES_REQUEST',
        response: 'MESSAGE_FORWARD_RULES_RESPONSE',
      });
      return normalizeMessageForwardRules(response.payload?.rules || []);
    } catch (error) {
      debugLogger.warn('[MessageForwarding] Failed to load forwarding rules from iframe:', error);
      return [];
    }
  }

  private trimForwardedKeys(): void {
    while (this.forwardedKeys.size > this.maxForwardedKeys) {
      const firstKey = this.forwardedKeys.values().next().value;
      if (!firstKey) break;
      this.forwardedKeys.delete(firstKey);
    }
  }
}
