import { describe, expect, it, vi } from 'vitest';
import { applyQuickReplySelection } from '../../content/services/smartReply/managers/QuickReplyManager';

describe('applyQuickReplySelection', () => {
  it('sets quick reply text into the input by default', async () => {
    const waPro = {
      setInputText: vi.fn().mockResolvedValue(undefined),
      sendMessage: vi.fn().mockResolvedValue(undefined),
    };

    await applyQuickReplySelection(waPro, '6586424504@c.us', 'Hello customer', false);

    expect(waPro.setInputText).toHaveBeenCalledWith('Hello customer', '6586424504@c.us');
    expect(waPro.sendMessage).not.toHaveBeenCalled();
  });

  it('sends quick reply directly when direct reply is enabled', async () => {
    const waPro = {
      setInputText: vi.fn().mockResolvedValue(undefined),
      sendMessage: vi.fn().mockResolvedValue(undefined),
    };

    await applyQuickReplySelection(waPro, '6586424504@c.us', 'Hello customer', true);

    expect(waPro.sendMessage).toHaveBeenCalledWith('6586424504@c.us', 'Hello customer');
    expect(waPro.setInputText).not.toHaveBeenCalled();
  });
});
