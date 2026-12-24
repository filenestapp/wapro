/** Types of /api/integrations, see docs/COMMERCIAL_CONTRACT.md §4.4. */

export type IntegrationScope = 'personal' | 'team';
export type IntegrationKind = 'read' | 'write';
export type IntegrationMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface IntegrationAuth {
  type: 'none' | 'api_key' | 'bearer' | 'basic' | 'oauth2';
  in?: 'header' | 'query';
  name?: string;
  username?: string;
  /** Only of oauth2. */
  tokenUrl?: string;
  clientId?: string;
  scope?: string;
  scheme?: string;
  params?: Record<string, string>;
}

/** People who cannot edit a connection get only its id, name and scope. */
export interface IntegrationConnection {
  id: string;
  name: string;
  scope: IntegrationScope;
  editable: boolean;
  baseUrl?: string;
  auth?: IntegrationAuth;
  hasSecret?: boolean;
  version?: number;
  updatedAt?: string;
}

export interface IntegrationConnectionInput {
  name: string;
  /** Only when it is created. */
  scope?: IntegrationScope;
  baseUrl: string;
  auth: IntegrationAuth;
  /** Left out to keep the stored one. */
  secret?: { value: string };
  version?: number;
}

export interface IntegrationRequest {
  method: IntegrationMethod;
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface IntegrationActionInput {
  connectionId: string;
  name?: string;
  kind: IntegrationKind;
  request: IntegrationRequest;
  output: Record<string, string>;
  timeoutSeconds?: number;
  version?: number;
}

/** People who cannot edit an action get only its id, name, scope, connection, kind and inputs. */
export interface IntegrationAction {
  id: string;
  name: string;
  scope: IntegrationScope;
  editable: boolean;
  connectionId: string;
  kind: IntegrationKind;
  /** The values the action sends, such as `contact.phone`. */
  inputs: string[];
  request?: IntegrationRequest;
  output?: Record<string, string>;
  timeoutSeconds?: number;
  version?: number;
  updatedAt?: string;
}

export interface IntegrationRunResult {
  runId: string;
  output: unknown;
  durationMs: number;
}

export interface IntegrationRun {
  runId: string;
  actionId: string | null;
  userId: number;
  startedAt: string;
  durationMs: number;
  /** `ok`, a failure type, or `unknown` while it runs and when its end was not recorded. */
  result: string;
  upstreamStatus: number | null;
  test: boolean;
}

/** Values for an action, grouped as in `inputs`. */
export type IntegrationInput = Record<string, Record<string, unknown>>;
