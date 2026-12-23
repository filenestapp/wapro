import { afterEach, expect, it, vi } from 'vitest';
import { AutoReplyService, ContextState } from '../../content/services/AutoReplyService';
import { iframeWorkflowService } from '../../content/services/iframeWorkflowService';

afterEach(() => vi.restoreAllMocks());

it('runs the flow of the menu entry the customer picked', async () => {
  const service = AutoReplyService.getInstance() as any;
  const executeWorkflow = vi
    .spyOn(iframeWorkflowService, 'executeWorkflowViaIframe')
    .mockResolvedValue({ code: 0, data: { reply: 'Hello' }, message: '' } as any);
  const sendAutoReply = vi.spyOn(service, 'sendAutoReply').mockResolvedValue(undefined);

  await service.handleRootMenuState(
    'message-1',
    '1',
    '111@c.us',
    { state: ContextState.ROOT_MENU, language: 'en', workflowMessages: [] },
    { knowledgeEntries: [{ answerType: 'workflow', workflowId: 'flow-1' }] }
  );

  expect(executeWorkflow.mock.calls[0][0]).toBe('flow-1');
  expect(sendAutoReply).toHaveBeenCalledWith('111@c.us', expect.stringContaining('Hello'));
});
