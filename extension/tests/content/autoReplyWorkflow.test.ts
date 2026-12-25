import { afterEach, expect, it, vi } from 'vitest';
import { AutoReplyService, ContextState } from '../../content/services/AutoReplyService';
import { iframeWorkflowService } from '../../content/services/iframeWorkflowService';

afterEach(() => vi.restoreAllMocks());

it('sends nothing to the customer when the external system failed', async () => {
  const service = AutoReplyService.getInstance() as any;
  const execute = vi.spyOn(iframeWorkflowService, 'executeWorkflowViaIframe').mockResolvedValue({
    code: 502,
    data: { upstreamStatus: 500 },
    message: 'Target server returned status 500',
  } as any);
  const sendAutoReply = vi.spyOn(service, 'sendAutoReply').mockResolvedValue(undefined);

  await service
    .handleRootMenuState(
      'message-1',
      '1',
      '111@c.us',
      { state: ContextState.ROOT_MENU, language: 'en', workflowMessages: [] },
      { knowledgeEntries: [{ answerType: 'workflow', workflowId: 'flow-1' }] }
    )
    .catch(() => undefined);

  expect(execute).toHaveBeenCalledTimes(1);
  expect(sendAutoReply).not.toHaveBeenCalled();
});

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
  expect(executeWorkflow.mock.calls[0][1]).toMatchObject({ automatic: true });
  expect(sendAutoReply).toHaveBeenCalledWith('111@c.us', expect.stringContaining('Hello'));
});

it.each([['a text', 'internal note'], ['other fields', { message: 'internal', text: 'internal' }], ['no text in reply', { reply: { id: 1 } }]])(
  'sends the customer nothing from %s of the answer', async (_label, data) => {
    const service = AutoReplyService.getInstance() as any;
    vi.spyOn(iframeWorkflowService, 'executeWorkflowViaIframe').mockResolvedValue({ code: 0, data, message: '' } as any);
    const sendAutoReply = vi.spyOn(service, 'sendAutoReply').mockResolvedValue(undefined);
    await service.handleRootMenuState(
      'message-1', '1', '111@c.us',
      { state: ContextState.ROOT_MENU, language: 'en', workflowMessages: [] },
      { knowledgeEntries: [{ answerType: 'workflow', workflowId: 'flow-1' }] }
    );
    expect(sendAutoReply).not.toHaveBeenCalled();
  }
);
