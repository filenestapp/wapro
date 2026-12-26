import { afterEach, expect, it, vi } from 'vitest';
import { WAProService } from '../../content/services/WAProService';

afterEach(() => vi.unstubAllGlobals());

const service = WAProService.getInstance();
const id = '1@c.us';
const sends = {
  sendCatalogMessage: () => service.sendCatalogMessage(id, id, {}),
  sendScheduledCallMessage: () => service.sendScheduledCallMessage(id, {}),
  sendChargeMessage: () => service.sendChargeMessage(id, []),
  sendEventMessage: () => service.sendEventMessage(id, {} as any),
  sendCreatePollMessage: () => service.sendCreatePollMessage(id, 'Poll', ['A', 'B']),
  sendPixKeyMessage: () => service.sendPixKeyMessage(id, {}),
  sendLocationMessage: () => service.sendLocationMessage(id, {}),
  sendListMessage: () => service.sendListMessage(id, {}),
  sendVCardContactMessage: () => service.sendVCardContactMessage(id, id),
};

it.each(Object.entries(sends))('%s distinguishes validation, lost acknowledgements and OK', async (method, send) => {
  const chat: Record<string, any> = {};
  vi.stubGlobal('WPP', { chat });
  expect(await send()).toMatchObject({ outcome: 'failed' });
  const refused = Object.assign(new Error('No chat'), { code: 'send_lookup_failed' });
  chat[method] = vi.fn().mockRejectedValueOnce(refused)
    .mockRejectedValueOnce(new Error('Lost connection'))
    .mockImplementationOnce(async () => ({ id: 'queued', sendMsgResult: Promise.reject(refused) }))
    .mockResolvedValueOnce({ sendMsgResult: { messageSendResult: 'ERROR_UNKNOWN' } })
    .mockResolvedValueOnce({ sendMsgResult: { messageSendResult: 'OK' } });
  expect(await send()).toMatchObject({ outcome: 'failed', messageSendResult: 'No chat' });
  for (let i = 0; i < 3; i++) expect(await send()).toMatchObject({ outcome: 'unconfirmed', messageSendResult: 'Message send no result' });
  expect(await send()).toMatchObject({ outcome: 'sent', messageSendResult: 'OK' });
  expect(chat[method]).toHaveBeenCalledTimes(5);
});

it.each([
  ['sendListMessage', 'invalid_list_size'], ['sendListMessage', 'invalid_list_type'],
  ['sendEventMessage', 'callType_is_invalid'], ['sendScheduledCallMessage', 'callType_is_invalid'],
  ['sendChargeMessage', 'product_not_found'], ['sendChargeMessage', 'product_collection_unavailable'],
  ['sendChargeMessage', 'parameter_not_fount'], ['sendPixKeyMessage', 'parameter_not_fount'],
] as const)('%s keeps the validation message for %s', async (method, code) => {
  vi.stubGlobal('WPP', { chat: { [method]: vi.fn().mockRejectedValue(Object.assign(new Error('Refused'), { code })) } });
  expect(await sends[method]()).toMatchObject({ outcome: 'failed', messageSendResult: 'Refused' });
});

it('handles reactions and command-only status and raw sends without inferring success from a resolved call', async () => {
  const sendReactionToMessage = vi.fn().mockResolvedValueOnce({ sendMsgResult: 'OK' }).mockResolvedValueOnce({});
  const sendRawMessage = vi.fn().mockResolvedValue({ sendMsgResult: { messageSendResult: 'ERROR_UNKNOWN' } });
  const sendTextStatus = vi.fn().mockRejectedValue(new Error('lost ack'));
  vi.stubGlobal('WPP', { chat: { sendReactionToMessage, sendRawMessage }, status: { sendTextStatus } });
  service.setWAReadyState(true);
  try {
    expect((await service.sendReactionToMessage('m', 'x')).outcome).toBe('sent');
    expect((await service.sendReactionToMessage('m', 'x')).outcome).toBe('unconfirmed');
    expect((await service.callWPPMethod('chat', 'sendRawMessage', { id, message: {} })).outcome).toBe('unconfirmed');
    expect((await service.callWPPMethod('status', 'sendTextStatus', { text: 'Hello' })).outcome).toBe('unconfirmed');
  } finally {
    service.setWAReadyState(false);
  }
});

it('passes only cloneable forwarding results across the page bridge for a single message', async () => {
  const forwardMessages = vi.fn()
    .mockRejectedValueOnce(Object.assign(new Error('Not found'), { code: 'msg_not_found' }))
    .mockRejectedValueOnce(new Error('Lost connection'))
    .mockResolvedValueOnce([{ id: 'm', fn() {} }])
    .mockResolvedValueOnce([]);
  vi.stubGlobal('WPP', { chat: { forwardMessages } });
  const forward = async () => structuredClone(await service.forwardMessages(id, ['m']));
  expect(await forward()).toMatchObject({ outcome: 'failed', messageSendResult: 'Not found' });
  expect(await forward()).toMatchObject({ outcome: 'unconfirmed' });
  expect(await forward()).toEqual(['m']);
  expect(await forward()).toEqual([]);
});

it('does not classify a later order decline error as a failed message send', async () => {
  const error = Object.assign(new Error('No chat'), { code: 'send_lookup_failed' });
  const decline = vi.fn().mockRejectedValue(error);
  vi.stubGlobal('WPP', { order: { decline } });
  await expect(service.callWPPMethod('order', 'decline', { options: {} })).rejects.toBe(error);
  expect(decline).toHaveBeenCalledOnce();
});
