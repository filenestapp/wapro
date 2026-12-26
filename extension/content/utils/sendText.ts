import type { messageSendResult } from '../../src/types/whatsapp';
import { debugLogger } from './debug';

/** Sends a WhatsApp message. Throws if WhatsApp refused it. After any other error it may have left already, so it is 'unsure'. */
export async function sendText(waPro: any, chatId: string, message: string, quotedMsg?: string): Promise<'sent' | 'sentWithoutQuote' | 'unsure'> {
  let answer: messageSendResult | undefined;
  try {
    answer = await waPro.sendMessage(chatId, message, ...(quotedMsg ? [{ quotedMsg }] : []));
  } catch (error) {
    debugLogger.error('No answer after sending a WhatsApp message:', error);
    return 'unsure';
  }
  const said: unknown = answer?.messageSendResult;
  if (said === 'OK') return answer?.quotedMsgFallback ? 'sentWithoutQuote' : 'sent';
  debugLogger.error('WhatsApp message not sent:', said);
  if (answer?.outcome === 'failed') throw said;
  return 'unsure';
}
