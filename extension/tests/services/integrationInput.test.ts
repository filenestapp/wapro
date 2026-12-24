import { afterEach, expect, it, vi } from 'vitest';
import { buildActionInput, type InputSource } from '../../src/services/integrationInput';

const ALL = ['contact.id', 'contact.phone', 'contact.name', 'contact.email', 'contact.tags', 'contact.isGroup', 'message.id', 'message.text', 'message.at', 'message.fromMe', 'sender.id', 'sender.name', 'user.id', 'user.name', 'chat.messages'];
const source = (more: Partial<InputSource> = {}): InputSource => ({
  chatId: '6580001111@c.us',
  getContact: vi.fn(async () => ({ contactInfo: { name: 'Ann' }, customData: { email: 'ann@example.com', customTags: ['VIP'] } }) as any),
  getSender: vi.fn(async () => ({ name: 'Bob' })),
  getUser: vi.fn(async () => ({ id: { _serialized: 'me@c.us' }, name: 'Me' }) as any),
  ...more,
});
afterEach(() => vi.useRealTimers());

it('collects only what the action asks for', async () => {
  const from = source();
  expect(await buildActionInput(['contact.phone'], from)).toEqual({ contact: { phone: '6580001111' } });
  expect(from.getUser).not.toHaveBeenCalled();
  expect(from.getSender).not.toHaveBeenCalled();
  expect(await buildActionInput([], from)).toEqual({});
});

it('fills every value of a personal chat', async () => {
  const message: any = { id: 'm1', body: 'Hello', timestamp: 1766534400, fromMe: false, type: 'chat' };
  expect(await buildActionInput(ALL, source({ message, messages: [message, { type: 'image', body: 'base64', fromMe: true }] }))).toEqual({
    contact: { id: '6580001111@c.us', phone: '6580001111', name: 'Ann', email: 'ann@example.com', tags: ['VIP'], isGroup: false },
    message: { id: 'm1', text: 'Hello', at: 1766534400000, fromMe: false },
    sender: { id: '6580001111@c.us', name: 'Bob' },
    user: { id: 'me@c.us', name: 'Me' },
    chat: { messages: [{ fromMe: false, at: 1766534400000, text: 'Hello' }] },
  });
});

it('names the author of a group message and gives a group no phone number', async () => {
  const message: any = { id: 'm1', body: 'Hi', author: '651@c.us', fromMe: false };
  expect(await buildActionInput(['contact.phone', 'contact.isGroup', 'sender.id'], source({ chatId: '1-2@g.us', message }))).toEqual({
    contact: { isGroup: true }, sender: { id: '651@c.us' },
  });
});

it('leaves out what cannot be read, and what is not there without a chat', async () => {
  vi.useFakeTimers();
  const waiting = buildActionInput(['contact.name', 'user.name'], source({ getContact: async () => { throw new Error('no'); }, getUser: () => new Promise(() => {}) }));
  await vi.advanceTimersByTimeAsync(3000);
  expect(await waiting).toEqual({});
  vi.useRealTimers();
  expect(await buildActionInput(ALL, source({ chatId: '' }))).toEqual({ user: { id: 'me@c.us', name: 'Me' }, chat: { messages: [] } });
});
