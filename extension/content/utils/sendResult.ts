import type { messageSendResult } from '../../src/types/whatsapp';

const NO_RESULT = 'Message send no result';
const MISSING_MESSAGE = 'msg_not_found';
const MISSING_CHAT = 'chat_not_found';
const QUOTE_ERRORS = new Set([MISSING_MESSAGE, 'invalid_quoted_msg', 'quoted_msg_can_not_reply']);
const CHAT_ERRORS = [MISSING_CHAT, 'invalid_wid', 'send_lookup_failed'];
const BUTTON_ERRORS = ['buttons_not_a_array', 'buttons_must_between_1_and_3_options', 'reply_and_cta_btn_not_allowed'];
const EXTRA_ERRORS: Record<string, string[]> = {
  sendListMessage: ['invalid_list_type', 'invalid_list_size'],
  sendEventMessage: ['callType_is_invalid'],
  sendChargeMessage: ['parameter_not_fount', 'product_not_found', 'product_collection_unavailable'],
  sendPixKeyMessage: ['parameter_not_fount'],
  sendTextMessage: BUTTON_ERRORS,
  sendLocationMessage: [...BUTTON_ERRORS, 'not_alowed_more_then_three_buttons'],
  sendFileMessage: ['file_too_large', 'file_prep_failed'],
  sendProductMessage: ['product_not_found', 'product_image_not_found', 'product_business_owner_not_found'],
  sendBookingMessage: ['booking_destination_required', 'invalid_booking_date'],
  sendCarouselMessage: [...BUTTON_ERRORS, 'carousel_cards_not_an_array', 'carousel_cards_out_of_range',
    'carousel_card_media_not_image', 'carousel_external_url_not_supported', 'carousel_image_upload_failed',
    'carousel_image_protobuf_not_found'],
  requestPhoneNumber: ['not_a_lid_chat'],
};
const PREPARATION_ERRORS = new Set([
  ...CHAT_ERRORS, 'not_a_group', 'mentioned_is_not_user',
  'message_key_is_not_from_me', 'message_key_remote_id_is_not_same_of_chat', 'mentioned_list_is_not_array',
]);
const RAW_ERRORS = new Set([
  'can_not_send_message_to_this_groupType', 'type_not_valid_for_newsletter', 'group_not_exist', 'is_not_community',
]);

export function failedSend(error: unknown): messageSendResult {
  const message = error instanceof Error ? error.message : error;
  const reason = typeof message === 'string' && message ? message : 'Unknown error';
  const reserved = reason === 'OK' || reason.startsWith('ERROR_') || reason === NO_RESULT || reason === 'SEND_UNCONFIRMED';
  return {
    outcome: 'failed',
    messageSendResult: reserved ? `Message send failed: ${reason}` : reason,
    ack: 0, id: '', t: 0,
  };
}

const unconfirmedSend = (): messageSendResult => ({
  outcome: 'unconfirmed', messageSendResult: NO_RESULT, ack: 0, id: '', t: 0,
});

// Only use validation codes from the initial WA-JS call, never from a later acknowledgement.
function refused(method: string, error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code ?? '';
  if (method === 'sendReactionToMessage') return code === MISSING_MESSAGE || code === MISSING_CHAT;
  if (method === 'forwardMessages') return CHAT_ERRORS.includes(code) || code === MISSING_MESSAGE || code === 'forward_messages_not_available';
  const media = method === 'sendFileMessage' || method === 'sendProductMessage';
  return PREPARATION_ERRORS.has(code) || EXTRA_ERRORS[method]?.includes(code) ||
    (!media && (RAW_ERRORS.has(code) || QUOTE_ERRORS.has(code))) ||
    (error === 'invalid_data_url' && (media || method === 'sendCarouselMessage'));
}

export async function sendViaWpp(method: string, args: unknown[], withoutQuote?: (error: unknown) => Promise<messageSendResult>): Promise<messageSendResult> {
  const status = method.endsWith('Status');
  const chat = status ? (window.WPP as any)?.status : window.WPP?.chat;
  const send = chat?.[method];
  if (typeof send !== 'function') return failedSend(method === 'sendFileMessage' ? 'File message send failed' : 'Message send failed');

  let result;
  try {
    result = await send.apply(chat, args);
  } catch (error: any) {
    if (withoutQuote && QUOTE_ERRORS.has(error?.code)) return withoutQuote(error);
    const kind = method === 'sendScheduledCallMessage' ? 'sendEventMessage'
      : method === 'sendImageStatus' || method === 'sendVideoStatus' ? 'sendFileMessage' : method;
    return refused(kind, error) ? failedSend(error) : unconfirmedSend();
  }

  try {
    const answer = await result?.sendMsgResult;
    const code = method === 'sendReactionToMessage' ? answer : answer?.messageSendResult;
    const sent = code === 'OK';
    const network = method === 'sendTextMessage' && code === 'ERROR_NETWORK';
    return {
      outcome: sent ? 'sent' : 'unconfirmed',
      messageSendResult: sent || network ? code : NO_RESULT,
      id: result?.id ?? '', ack: result?.ack ?? 0, t: answer?.t ?? 0,
    };
  } catch {
    return unconfirmedSend();
  }
}

export async function forwardViaWpp(to: string, ids: string[], options: unknown) {
  const chat = window.WPP?.chat;
  if (!to || !Array.isArray(ids) || !ids.length || typeof chat?.forwardMessages !== 'function') {
    return failedSend('Message send failed');
  }
  try {
    // WA-JS returns the messages it could not forward. Keep the array for command callers.
    const failures = await chat.forwardMessages(to, ids, options);
    // The failed MsgModel itself may not survive the page-to-content structured clone.
    if (ids.length === 1 && failures?.length === 1 && Array.isArray(failures)) return ids;
    return Array.isArray(failures) ? failures : unconfirmedSend();
  } catch (error) {
    return refused('forwardMessages', error) ? failedSend(error) : unconfirmedSend();
  }
}
