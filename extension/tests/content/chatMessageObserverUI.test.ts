import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionService } from '../../content/services/PermissionService';
import { ChatMessageObserverUI } from '../../content/services/chatMessage/ChatMessageObserverUI';

describe('ChatMessageObserverUI queueMessageFunctionsUpdate', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await PermissionService.getInstance().save({});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('clears pendingMessageCandidates and stops recursing when messageFunctions permission is disabled', async () => {
    const observerUI = ChatMessageObserverUI.getInstance() as unknown as {
      pendingMessageCandidates: Set<HTMLElement>;
      queueMessageFunctionsUpdate: (container?: HTMLElement | null) => Promise<void>;
      updateMessageFunctions: (container?: HTMLElement | null) => Promise<void>;
    };

    const candidate = document.createElement('div');
    const container = document.createElement('div');
    observerUI.pendingMessageCandidates.clear();
    observerUI.pendingMessageCandidates.add(candidate);

    const updateSpy = vi.spyOn(observerUI, 'updateMessageFunctions');

    await observerUI.queueMessageFunctionsUpdate(container);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(observerUI.pendingMessageCandidates.size).toBe(0);
    expect(updateSpy).toHaveBeenCalledTimes(1);
  });

  it('clears pendingMessageCandidates and stops recursing when chat container is missing', async () => {
    const perms = PermissionService.getInstance();
    await perms.save({ messageFunctions: true });

    const observerUI = ChatMessageObserverUI.getInstance() as unknown as {
      pendingMessageCandidates: Set<HTMLElement>;
      currentChatId?: string;
      queueMessageFunctionsUpdate: (container?: HTMLElement | null) => Promise<void>;
      updateMessageFunctions: (container?: HTMLElement | null) => Promise<void>;
    };

    const candidate = document.createElement('div');
    observerUI.currentChatId = '123456@c.us';
    observerUI.pendingMessageCandidates.clear();
    observerUI.pendingMessageCandidates.add(candidate);

    const updateSpy = vi.spyOn(observerUI, 'updateMessageFunctions');

    await observerUI.queueMessageFunctionsUpdate(null);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(observerUI.pendingMessageCandidates.size).toBe(0);
    expect(updateSpy).toHaveBeenCalledTimes(1);
  });
});
