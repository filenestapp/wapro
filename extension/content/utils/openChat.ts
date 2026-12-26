import { t } from '../services/i18nService';
import { isSameChatId } from '../services/message/autoReplyDecision.mjs';
import { debugLogger } from './debug';
import { toast } from './toastUtils';

/** The user waits for the answer, so not for as long as other questions may take. */
const ANSWER_MS = 3000;

/** The chat WhatsApp shows at this moment, '' for none. Null if it does not answer. */
async function getOpenChatId(waPro: any): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const chatId = await Promise.race([
      waPro.getActiveChatId(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('No answer')), ANSWER_MS); }),
    ]);
    if (!chatId) return '';
    return typeof chatId === 'string' && chatId.includes('@') ? chatId : null;
  } catch (error) {
    debugLogger.warn('WhatsApp did not say which chat is open', error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The open chat. If it is not `expected`, or not known, this tells the user and returns ''. Then nothing may be done. */
export async function confirmOpenChat(waPro: any, expected?: string): Promise<string> {
  const chatId = await getOpenChatId(waPro);
  if (chatId && (expected === undefined || isSameChatId(chatId, expected))) return chatId;
  toast.warning(t(chatId === null ? 'whatsappUnavailable' : 'chatJustChanged'));
  return '';
}
