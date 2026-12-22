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
    getMessageStats: vi.fn().mockReturnValue({}),
    getMessagesForContacts: vi.fn().mockResolvedValue([{ contactId: 'c1', messages: [{ id: 'm1' }] }]),
  },
}));
vi.mock('../../src/services/dataProviders/hybridProvider', () => ({
  hybridDataProvider: {
    aiPrompts: { list: vi.fn().mockResolvedValue([{ id: 'p1', name: 'prompt', content: 'x' }]), get: vi.fn().mockResolvedValue(null) },
    aiAnalysisReports: { list: vi.fn().mockResolvedValue([]), create: mocks.createReport },
  },
}));

import { useAIAnalysis } from '../../src/pages/AIAnalysis/hooks/useAIAnalysis';

const t = (key) => key;

const runAnalysis = async () => {
  const { result } = renderHook(() => useAIAnalysis(t));
  await waitFor(() => expect(result.current.prompts).toHaveLength(1));
  act(() => {
    result.current.setSelectedContactIds(['c1']);
    result.current.setSelectedPrompt('p1');
  });
  await act(() => result.current.handleRunAnalysis());
  return result;
};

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
    const result = await runAnalysis();

    expect(mocks.analyze).toHaveBeenCalledTimes(1);
    expect(result.current.loading).toBe(false);
    expect(result.current.toast).toMatchObject({ isOpen: true, type: 'error', title, message });
    expect(mocks.createReport).not.toHaveBeenCalled();
  });
});

const interrupted = () => Object.assign(new Error('The stream ended before it was complete'), { code: 'STREAM_INTERRUPTED' });

describe('an interrupted AI analysis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    [mocks.analyze, mocks.createReport].forEach((mock) => mock.mockReset());
  });

  it.each([
    ['the connection ends', interrupted],
    ['the server reports an error', () => Object.assign(new Error('AI service rate limit reached'), { code: 'AI_STREAM_ERROR' })],
  ])('keeps the received part on the page without saving it when %s', async (_, failure) => {
    mocks.analyze.mockImplementation(async (_request, { onStart, onChunk }) => {
      onStart();
      onChunk('first part');
      throw failure();
    });
    const result = await runAnalysis();

    expect(mocks.createReport).not.toHaveBeenCalled();
    expect(result.current.analysisResults).toMatchObject([{ status: 'incomplete', markdownContent: 'first part' }]);
    expect(result.current.loading).toBe(false);
    expect(result.current.toast).toMatchObject({ type: 'error', title: 'analysisInterrupted', message: 'analysisInterruptedPartMessage' });
  });

  it('calls a gateway timeout a server error', async () => {
    mocks.analyze.mockRejectedValue(Object.assign(new Error('HTTP error! status: 504'), { status: 504 }));
    const result = await runAnalysis();
    expect(result.current.toast).toMatchObject({ type: 'error', title: 'serverError', message: 'serverErrorMessage' });
  });

  it('says that nothing was saved when no text arrived', async () => {
    mocks.analyze.mockRejectedValue(interrupted());
    const result = await runAnalysis();

    expect(mocks.createReport).not.toHaveBeenCalled();
    expect(result.current.analysisResults).toEqual([]);
    expect(result.current.toast).toMatchObject({ type: 'error', title: 'analysisInterrupted', message: 'analysisInterruptedMessage' });
  });

  it('does not call a complete report incomplete when saving it fails', async () => {
    mocks.analyze.mockImplementation(async (_request, { onChunk }) => onChunk('whole report'));
    mocks.createReport.mockRejectedValue(new Error('storage full'));
    const result = await runAnalysis();

    expect(result.current.analysisResults).toEqual([]);
    expect(result.current.toast).toMatchObject({ type: 'error', title: 'analysisFailed' });
  });
});

describe('a complete AI analysis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    [mocks.analyze, mocks.createReport].forEach((mock) => mock.mockReset());
  });

  it('is saved to history', async () => {
    mocks.analyze.mockImplementation(async (_request, { onChunk }) => onChunk('report'));
    await runAnalysis();
    expect(mocks.createReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'completed', markdownContent: 'report' }));
  });
});

describe('an exhausted AI quota', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    [mocks.analyze, mocks.createReport].forEach((mock) => mock.mockReset());
  });

  it('leaves the message to the upgrade dialog', async () => {
    const quota = Object.assign(new Error('Monthly AI credits limit reached.'), { status: 429, code: 'AI_QUOTA_EXCEEDED' });
    mocks.analyze.mockRejectedValue(quota);
    const result = await runAnalysis();
    expect(result.current.toast.isOpen).toBe(false);
    expect(result.current.loading).toBe(false);
    expect(mocks.createReport).not.toHaveBeenCalled();
  });
});
