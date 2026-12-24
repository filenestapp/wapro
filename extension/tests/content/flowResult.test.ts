import { afterEach, expect, it, vi } from 'vitest';
import { ModalManager } from '../../content/services/chatMessage/modal/ModalManager';

afterEach(() => vi.restoreAllMocks());

it('an answer that asks to be sent is only shown for review', async () => {
  const manager = ModalManager.getInstance() as any;
  const send = vi.spyOn(manager.waPro, 'sendMessage').mockResolvedValue(undefined);
  const review = vi.spyOn(manager, 'showEditableModal').mockResolvedValue(null);
  const answer = { type: 'autoSend', data: { to: '222@c.us', message: 'Hi' } };
  await manager.showFunctionResultModal(answer, {} as any, 'm1', '111@c.us');
  expect(send).not.toHaveBeenCalled();
  expect(review).toHaveBeenCalledWith(answer, {}, 'm1', '111@c.us', undefined, undefined);
});
