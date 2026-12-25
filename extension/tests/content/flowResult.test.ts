import { afterEach, expect, it, vi } from 'vitest';
import { toast } from '../../content/utils/toastUtils';
import { iframeWorkflowService } from '../../content/services/iframeWorkflowService';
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

it.each([
  ['sendToIframe response timeout', /^It may|No result arrived in time/],
  ['Invalid workflow graph (step 2): Delay node d requires a positive duration', /: .*2$/],
])('a flow started from a result says what is known: %s', async (message, expected) => {
  const manager = ModalManager.getInstance() as any;
  vi.spyOn(manager, 'collectModalData').mockResolvedValue({ actionType: 'workflow', workflowId: 'w1', content: 'Hi' });
  vi.spyOn(manager, 'loadWorkflows').mockResolvedValue(undefined);
  vi.spyOn(iframeWorkflowService, 'executeWorkflowViaIframe').mockResolvedValue({ code: -1, message } as any);
  const error = vi.spyOn(toast, 'error').mockImplementation(() => undefined as any);
  let execute!: HTMLButtonElement;
  const createRow = manager.createControlRow.bind(manager);
  vi.spyOn(manager, 'createControlRow').mockImplementation((...args: unknown[]) => {
    const row = createRow(...args);
    execute = row.executeButton;
    return row;
  });
  const closed = manager.showEditableModal({ content: 'Hi' }, {} as any, 'm1', '111@c.us');
  await vi.waitFor(() => expect(execute).toBeDefined());
  await Promise.resolve();
  execute.click();
  await closed;
  expect(error).toHaveBeenCalledOnce();
  expect(error.mock.calls[0][0]).toMatch(expected);
});
