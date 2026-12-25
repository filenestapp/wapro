/**
 * Integration connections and actions (docs/COMMERCIAL_CONTRACT.md §4.4). The server holds the
 * addresses and keys and calls the external systems; this device keeps neither.
 */

import type {
  ApiResponse,
  IntegrationAction,
  IntegrationActionInput,
  IntegrationConnection,
  IntegrationConnectionInput,
  IntegrationInput,
  IntegrationRun,
  IntegrationRunResult,
} from '../types/whatsapp';
import { apiClient, APIError } from './apiClient';
import { debugLogger } from '../utils/debug';
import { t } from '../utils/translation';

/** A little more than the longest action (270 seconds), so the server always answers first. */
const RUN_TIMEOUT_MS = 285_000;
const ACTIONS_FRESH_MS = 60_000;

const TEXT_BY_CODE: Record<string, string> = {
  INTEGRATION_NOT_FOUND: 'cnErrNotFound',
  INTEGRATION_CHANGED: 'cnErrChanged',
  INTEGRATION_LIMIT_REACHED: 'cnErrLimit',
  INTEGRATION_UNAVAILABLE: 'cnErrUnavailable',
  INTEGRATION_STOPPING: 'cnErrStopping',
  CARD_ACTION_WRITES: 'cnErrCardWrites',
  CARD_TIMEOUT: 'cnErrCardSlow',
  UPGRADE_REQUIRED: 'cnErrPlan',
  EMAIL_VERIFICATION_REQUIRED: 'accessVerify',
  NUMBER_NOT_CONFIRMED: 'numberNotConnected',
};

/** The failure types of a run. A type this version does not know gets a general text. */
export const RUN_FAILURES = [
  'auth_failed', 'not_found', 'rate_limited', 'rejected', 'upstream_error', 'unreachable', 'timeout',
  'blocked_address', 'redirect_refused', 'invalid_answer', 'sign_in_missing',
];

export const runFailureText = (type: unknown, translate = t): string =>
  translate(RUN_FAILURES.includes(String(type)) ? `cnRun_${type}` : 'cnRunFailed');

/** What went wrong, in the user's language. It never holds text from the external system. */
export function integrationErrorText(error: unknown, translate = t): string {
  if (!(error instanceof APIError)) return translate('cnErrNoAnswer');
  if (error.code === 'INTEGRATION_RUN_FAILED') return runFailureText(error.data?.type, translate);
  if (TEXT_BY_CODE[String(error.code)]) return translate(TEXT_BY_CODE[String(error.code)]);
  switch (error.status) {
    case 401: return translate('cnErrSignIn');
    case 403: return translate('fpNoPermission');
    case 429: return translate('cnErrTooMany').replace('{seconds}', String(error.data?.retryAfterSeconds || 60));
    case 400: return translate('cnErrInvalid').replace('{reason}', error.message);
    default: return translate('cnErrNoAnswer');
  }
}

class IntegrationService {
  private actions: { session: string; at: number; list: Promise<IntegrationAction[]> } | null = null;

  private async call<T>(path: string, options: Parameters<typeof apiClient.request>[1] = {}): Promise<T> {
    const answer: ApiResponse<T> = await apiClient.request<T>(`/integrations${path}`, { suppressErrorToast: true, ...options });
    if (answer.code !== 0) throw new APIError(answer.message || '', 500, answer.code, answer.data, false);
    return answer.data as T;
  }

  /** Runs go over HTTP only: a WebSocket request that gets no answer is sent again and could write twice. */
  private async run(path: string, body: unknown): Promise<IntegrationRunResult> {
    try {
      const result = await this.call<IntegrationRunResult>(path, { method: 'POST', body, skipWebSocket: true, timeout: RUN_TIMEOUT_MS });
      debugLogger.log('[Integrations] Run ok:', result.runId);
      return result;
    } catch (error) {
      const { code, data } = error as APIError;
      debugLogger.warn('[Integrations] Run failed:', code, data?.type, data?.runId);
      throw error;
    }
  }

  private async change<T>(path: string, method: 'POST' | 'PUT' | 'DELETE', body?: unknown): Promise<T> {
    try {
      return await this.call<T>(path, { method, body });
    } finally {
      this.actions = null;
    }
  }

  async listConnections(): Promise<IntegrationConnection[]> {
    return (await this.call<IntegrationConnection[]>('/connections')) ?? [];
  }

  /** `id` replaces that connection, otherwise a new one is made. */
  saveConnection(input: IntegrationConnectionInput, id?: string): Promise<IntegrationConnection> {
    return id
      ? this.change(`/connections/${encodeURIComponent(id)}`, 'PUT', input)
      : this.change('/connections', 'POST', input);
  }

  /** Deletes the connection with its actions. */
  deleteConnection(id: string): Promise<void> {
    return this.change(`/connections/${encodeURIComponent(id)}`, 'DELETE');
  }

  /** The actions this user can run. The list is kept for a minute, unless `fresh` is set. */
  listActions({ fresh = false } = {}): Promise<IntegrationAction[]> {
    const session = apiClient.getAuthToken() || '';
    const known = this.actions;
    if (!fresh && known && known.session === session && Date.now() - known.at < ACTIONS_FRESH_MS) return known.list;
    const list = this.call<IntegrationAction[]>('/actions').then((items) => items ?? []);
    const entry = { session, at: Date.now(), list };
    this.actions = entry;
    list.catch(() => {
      if (this.actions === entry) this.actions = null;
    });
    return list;
  }

  /** An action by its id. One that is not in the kept list may be new, so the server is asked again. */
  async getAction(id: string): Promise<IntegrationAction> {
    const find = (list: IntegrationAction[]) => list.find((action) => action.id === id);
    const action = find(await this.listActions()) ?? find(await this.listActions({ fresh: true }));
    if (!action) throw new APIError('Action not found', 404, 'INTEGRATION_NOT_FOUND', null, false);
    return action;
  }

  saveAction(input: IntegrationActionInput, id?: string): Promise<IntegrationAction> {
    return id
      ? this.change(`/actions/${encodeURIComponent(id)}`, 'PUT', input)
      : this.change('/actions', 'POST', input);
  }

  deleteAction(id: string): Promise<void> {
    return this.change(`/actions/${encodeURIComponent(id)}`, 'DELETE');
  }

  runAction(id: string, input: IntegrationInput): Promise<IntegrationRunResult> {
    return this.run(`/actions/${encodeURIComponent(id)}/run`, { input });
  }

  /** Runs an action that is not saved. It really calls the external system. */
  testAction(action: IntegrationActionInput, input: IntegrationInput): Promise<IntegrationRunResult> {
    return this.run('/actions/test', { action, input });
  }

  async listRuns({ actionId, before, limit = 20 }: { actionId?: string; before?: string; limit?: number } = {}): Promise<IntegrationRun[]> {
    const query = new URLSearchParams({ limit: String(limit) });
    if (actionId) query.set('actionId', actionId);
    if (before) query.set('before', before);
    return (await this.call<IntegrationRun[]>(`/runs?${query}`)) ?? [];
  }
}

export const integrationService = new IntegrationService();
