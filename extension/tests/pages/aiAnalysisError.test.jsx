import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  analyze: vi.fn(),
  debugLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() },
  createReport: vi.fn(),
}));

vi.mock('../../src/utils/debug', () => ({ debugLogger: mocks.debugLogger, default: mocks.debugLogger }));
vi.mock('../../src/services/contactService', () => ({
  contactService: { list: vi.fn().mockResolvedValue([{ id: 'c1', name: 'n', phone: 'p' }]) },
}));
vi.mock('../../src/services/aiChatService', () => ({
  aiChatService: {
    analyzeConversations: mocks.analyze,
    getMessagesForContacts: vi.fn().mockResolvedValue([{ contactId: 'c1', messages: [{ id: 'm1' }] }]),
  },
}));
vi.mock('../../src/services/dataProviders/hybridProvider', () => ({
  hybridDataProvider: {
    aiPrompts: { list: vi.fn().mockResolvedValue([{ id: 'p1', name: 'prompt', content: 'x' }]) },
    aiAnalysisReports: { list: vi.fn().mockResolvedValue([]), create: mocks.createReport },
  },
}));

import { useAIAnalysis } from '../../src/pages/AIAnalysis/hooks/useAIAnalysis';

const t = (key) => key;

describe('a failed AI analysis', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['AI service rate limit reached', 'rateLimitError', 'rateLimitErrorMessage'],
    ['AI request timed out', 'analysisTimeout', 'analysisTimeoutMessage'],
    ['AI service network error', 'networkError', 'networkErrorMessage'],
    ['AI service authentication failed', 'authError', 'authErrorMessage'],
    ['AI service server error', 'serverError', 'serverErrorMessage'],
    ['AI analysis failed', 'analysisFailed', 'analysisFailedMessage'],
  ])('ends with a localized message and one request: %s', async (text, title, message) => {
    mocks.analyze.mockRejectedValue(Object.assign(new Error(text), { code: 'AI_STREAM_ERROR' }));
    const { result } = renderHook(() => useAIAnalysis(t));
    await waitFor(() => expect(result.current.prompts).toHaveLength(1));
    act(() => {
      result.current.setSelectedContactIds(['c1']);
      result.current.setSelectedPrompt('p1');
    });
    await act(() => result.current.handleRunAnalysis());

    expect(mocks.analyze).toHaveBeenCalledTimes(1);
    expect(result.current.loading).toBe(false);
    expect(result.current.toast).toMatchObject({ isOpen: true, type: 'error', title, message });
    expect(mocks.createReport).not.toHaveBeenCalled();
  });
});
