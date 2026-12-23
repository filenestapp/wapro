import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  debugLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() },
  analyzeConversations: vi.fn(),
  contactsList: vi.fn(),
  promptsList: vi.fn(),
  reportsList: vi.fn(),
  reportsCreate: vi.fn(),
  getMessagesForContacts: vi.fn(),
}));

vi.mock('../../src/utils/debug', () => ({ debugLogger: mocks.debugLogger, default: mocks.debugLogger }));
vi.mock('../../src/services/contactService', () => ({
  contactService: { list: mocks.contactsList },
}));
vi.mock('../../src/services/dataProviders/hybridProvider', () => ({
  hybridDataProvider: {
    aiPrompts: { list: mocks.promptsList, get: vi.fn(), update: vi.fn(), create: vi.fn(), delete: vi.fn() },
    aiAnalysisReports: { list: mocks.reportsList, create: mocks.reportsCreate, delete: vi.fn() },
  },
}));
vi.mock('../../src/services/aiChatService', () => ({
  aiChatService: {
    getMessagesForContacts: mocks.getMessagesForContacts,
    getMessageStats: vi.fn(() => ({
      totalMessages: 1,
      dateRange: { start: null, end: null },
      senders: new Set(['Alice']),
      mediaCount: 0,
    })),
    analyzeConversations: mocks.analyzeConversations,
  },
}));

import useAIAnalysis from '../../src/pages/AIAnalysis/hooks/useAIAnalysis';
import { APIError, EMAIL_VERIFICATION_REQUIRED } from '../../src/services/apiClient';
import { translations } from '../../src/i18n/translations';

const makeT = (lang: 'en' | 'zh' = 'en') => (key: string) =>
  (translations[lang] as Record<string, string>)[key] || (translations.en as Record<string, string>)[key] || key;

async function prepareHook(lang: 'en' | 'zh' = 'en') {
  const { result } = renderHook(() => useAIAnalysis(makeT(lang)));
  await waitFor(() => {
    expect(result.current.contacts).toHaveLength(1);
    expect(result.current.prompts).toHaveLength(1);
  });
  act(() => {
    result.current.setSelectedContactIds(['c1@c.us']);
    result.current.setSelectedPrompt('p1');
  });
  return result;
}

describe('useAIAnalysis session error handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.contactsList.mockResolvedValue([{ id: 'c1@c.us', name: 'Alice', phone: '123' }]);
    mocks.promptsList.mockResolvedValue([
      { id: 'p1', name: 'Summary', content: 'Summarize', type: 'custom', isActive: true },
    ]);
    mocks.reportsList.mockResolvedValue([]);
    mocks.getMessagesForContacts.mockResolvedValue([
      { contactId: 'c1@c.us', messages: [{ id: 'm1', body: 'Hello', fromName: 'Alice', timestamp: 1700000000000 }] },
    ]);
  });

  it('does not show an HTTP error toast when the sign-in dialog was already opened', async () => {
    mocks.analyzeConversations.mockRejectedValue(
      new APIError('Authentication token was rejected.', 401, 'SIGN_IN_REQUIRED', { dialogOpened: true }, false)
    );
    const result = await prepareHook('en');

    await act(async () => {
      await result.current.handleRunAnalysis();
    });

    expect(result.current.toast.isOpen).toBe(false);
    expect(result.current.currentAnalysis).toEqual({ status: 'error' });
  });

  it('does not show a toast when email verification dialog is already open', async () => {
    mocks.analyzeConversations.mockRejectedValue(
      new APIError('Verify email', 403, EMAIL_VERIFICATION_REQUIRED, null, false)
    );
    const result = await prepareHook('en');

    await act(async () => {
      await result.current.handleRunAnalysis();
    });

    expect(result.current.toast.isOpen).toBe(false);
  });

  it('shows the localized generic failure message when session changed during renewal', async () => {
    mocks.analyzeConversations.mockRejectedValue(
      new APIError('Session or workspace changed during renewal', 0, 'SESSION_CHANGED', null, false)
    );
    const result = await prepareHook('zh');

    await act(async () => {
      await result.current.handleRunAnalysis();
    });

    expect(result.current.toast.isOpen).toBe(true);
    expect(result.current.toast.message).toBe(translations.zh.analysisFailedMessage);
  });

  it('keeps provider authentication error messaging for AI_STREAM_ERROR', async () => {
    mocks.analyzeConversations.mockRejectedValue(
      Object.assign(new Error('AI service authentication failed'), { code: 'AI_STREAM_ERROR' })
    );
    const result = await prepareHook('en');

    await act(async () => {
      await result.current.handleRunAnalysis();
    });

    expect(result.current.toast.isOpen).toBe(true);
    expect(result.current.toast.message).toBe(translations.en.authErrorMessage);
  });
});
