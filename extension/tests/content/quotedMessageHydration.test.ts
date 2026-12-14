import { describe, expect, it, vi } from 'vitest';
import { hydrateWorkflowIncomingQuotedMessage } from '../../content/services/workflow/quotedMessageHydration.mjs';

describe('hydrateWorkflowIncomingQuotedMessage', () => {
  it('adds quotedMsg to incomingMessage when only quotedMsgId is present', async () => {
    const quotedMsg = { id: 'quoted-1', body: 'ACTIVATION TICKET: SNF5717K', type: 'chat' };
    const getMessageById = vi.fn().mockResolvedValue(quotedMsg);

    const context = await hydrateWorkflowIncomingQuotedMessage(
      {
        chatId: '120363@g.us',
        incomingMessage: {
          id: 'album-1',
          type: 'album',
          body: '',
          quotedMsgId: 'quoted-1',
        },
      },
      getMessageById,
      { warn: vi.fn() }
    );

    expect(getMessageById).toHaveBeenCalledWith('quoted-1');
    expect(context.incomingMessage.quotedMsg).toEqual(quotedMsg);
  });

  it('keeps existing quotedMsg without fetching again', async () => {
    const getMessageById = vi.fn();
    const existingQuotedMsg = { id: 'quoted-1', body: 'existing' };

    const context = await hydrateWorkflowIncomingQuotedMessage(
      {
        chatId: '120363@g.us',
        incomingMessage: {
          id: 'album-1',
          type: 'album',
          quotedMsgId: 'quoted-1',
          quotedMsg: existingQuotedMsg,
        },
      },
      getMessageById,
      { warn: vi.fn() }
    );

    expect(getMessageById).not.toHaveBeenCalled();
    expect(context.incomingMessage.quotedMsg).toBe(existingQuotedMsg);
  });
});
