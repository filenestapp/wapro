import { ApiProxyService } from '../ApiProxyService';
import { MessageService } from '../message/MessageService';
import { isSameChatId } from '../message/autoReplyDecision.mjs';
import type { WAProService } from '../WAProService';
import { FILL_WAIT_MS, type ReplyHost } from './replyDesk';

const messages = () => MessageService.getInstance() as MessageService;

/**
 * What the suggested reply needs from WhatsApp and from the panel.
 * This runs in the content script, where WhatsApp can only be asked through the page: `wa` returns that proxy.
 */
export const createReplyHost = (wa: () => WAProService): Omit<ReplyHost, 'onChange'> => ({
  async hasBotInfo() {
    const { payload } = await ApiProxyService.getInstance().sendToIframe({ type: 'GET_AI_ASSISTANT_BOT_INFO', payload: {} });
    if (payload?.success !== true) throw new Error('No answer');
    return !!payload.data?.role?.trim() && !!payload.data?.workContent?.trim();
  },
  write: async (chatId, signal) => messages().suggestReply(wa(), chatId, signal),
  fill: async (chatId, text, signal) => messages().fillReply(wa(), chatId, text, signal, Date.now() + FILL_WAIT_MS),
  async send(chatId, text) {
    const result = await wa().sendMessage(chatId, text);
    return result?.outcome === 'failed' ? 'failed' : result?.messageSendResult === 'OK';
  },
  isOpen: async chatId => isSameChatId(await wa().getActiveChatId(), chatId),
  async lastMessage(chatId) {
    const last = (await wa().getChatMessage(chatId, { count: 1 }, false)).at(-1);
    return last?.id ? { id: last.id, mine: last.fromMe === true } : undefined;
  },
});
