import { afterEach, expect, it, vi } from 'vitest';
import { ApiProxyService } from '../../content/services/ApiProxyService';
import { iframeWorkflowService } from '../../content/services/iframeWorkflowService';
import { MessageService } from '../../content/services/message/MessageService';

afterEach(() => vi.restoreAllMocks());

it('a contact entry never runs a Flow whose answer sends a message', async () => {
  const service = MessageService.getInstance() as any;
  const sendMessage = vi.fn();
  service.WAPro = { sendMessage, getMessageById: vi.fn() };
  service.mainUI = {
    currentUser: { id: 'me@c.us' },
    getAutoReplyEnabled: () => false,
    sendToIframe: vi.fn(),
  };
  const contact = vi.spyOn(ApiProxyService.getInstance(), 'sendToIframe').mockResolvedValue({
    payload: { contactData: { workflow: { id: 'flow-1', sentAt: Date.now() } } },
  } as any);
  const run = vi.spyOn(iframeWorkflowService, 'executeWorkflowViaIframe').mockResolvedValue({
    code: 0, message: '', data: { type: 'sendMessage', to: ['222@c.us'], message: 'Hi' },
  } as any);

  await service.handleNewMessage({
    type: 'NEW_MESSAGE_EVENT',
    payload: { message: { id: 'm1', type: 'chat', body: 'Hello', from: '111@c.us', chatId: '111@c.us' } },
  });

  expect(contact).toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
  expect(sendMessage).not.toHaveBeenCalled();
});
