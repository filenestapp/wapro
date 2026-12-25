import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workflowService } from '../../src/services/workflowService';
import SendCampaignMessage from '../../src/services/sendCampaignMessage';
import { captureBulkSession, captureWorkflowSession } from '../../src/services/bulkDispatchSession';
import { localClaimRecovery } from '../../src/services/scheduledCampaignManager';
import { authService, type IdentifyUserResponse } from '../../src/services/authService';
import { billingService, type SubscriptionSnapshot } from '../../src/services/billingService';
import { apiClient } from '../../src/services/apiClient';
import { websocketService } from '../../src/services/websocketService';
import { integrationService } from '../../src/services/integrationService';
import { contactService } from '../../src/services/contactService';
import { messageService } from '../../src/services/messageService';
import whatsappService from '../../src/services/whatsapp';
import { hybridDataProvider, useLocalDataProvider } from '../../src/services/dataProvider';
import {
  closeAllDatabases,
  getDatabaseForUser,
  initializeDatabase,
  switchUserDatabase,
} from '../../src/utils/database';
import { invalidateContactCache } from '../../src/utils/database/contactCache';
import { WORKFLOW_NODE_TYPES } from '../../src/pages/Workflows/utils/workflowGraph';

// WhatsApp has reported all chats.
vi.mock('../../src/services/chatsKnown', async (original) => ({ ...(await original<object>()), areChatsKnown: () => true, waitForChats: async () => true }));

let testDbCounter = 0;

function uniqueDbId(prefix: string): string {
  testDbCounter += 1;
  return `${prefix}-${Date.now()}-${testDbCounter}`;
}

function makeSubscription(
  tenantId: number,
  overrides: Partial<SubscriptionSnapshot> = {}
): SubscriptionSnapshot {
  return {
    tenantId,
    planCode: 'business',
    effectivePlanCode: 'business',
    planName: 'Business',
    status: 'active',
    billingInterval: 'month',
    seatLimit: 3,
    seatsUsed: 1,
    aiCreditsLimit: 10000,
    aiCreditsUsed: 0,
    aiCreditsRemaining: 10000,
    storageLimitMb: 10240,
    periodKey: '2026-12',
    cancelAtPeriodEnd: false,
    hasStripeCustomer: true,
    features: {
      cloud_sync: true,
      cloud_media: true,
      bulk_campaigns: true,
      ai: true,
      plugins_webhooks: true,
      team_portal: true,
    },
    pages: {
      dashboard: true,
      contacts: true,
      'bulk-message': true,
      'message-templates': true,
      workflow: true,
      credentials: true,
      plugins: true,
      settings: true,
    },
    operations: {
      'bulk-message:send': true,
      'bulk-message:create': true,
      'workflow:create': true,
      'workflow:update': true,
      'workflow:delete': true,
    },
    emailVerificationRequired: false,
    ...overrides,
  };
}

function makeSession(
  userId: number,
  tenantId: number,
  options: {
    token?: string;
    roleBulkSend?: boolean;
    webhooks?: boolean;
  } = {}
): IdentifyUserResponse {
  const roleBulkSend = options.roleBulkSend ?? true;
  const webhooks = options.webhooks ?? true;
  return {
    user: {
      id: userId,
      externalId: `${userId}@c.us`,
      email: `user${userId}@example.com`,
      displayName: `User ${userId}`,
      phone: `65000000${userId}`,
      locale: 'en',
      role: 'member',
    },
    tenant: {
      id: tenantId,
      code: `tenant-${tenantId}`,
      name: `Workspace ${tenantId}`,
    },
    token: options.token || `jwt-user-${userId}-tenant-${tenantId}`,
    refreshToken: `refresh-user-${userId}-tenant-${tenantId}`,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    permissions: {
      pages: {
        dashboard: true,
        contacts: true,
        'bulk-message': roleBulkSend,
        'message-templates': true,
        workflow: true,
        credentials: webhooks,
        plugins: webhooks,
        settings: true,
      },
      operations: {
        'bulk-message:send': roleBulkSend,
        'bulk-message:create': roleBulkSend,
        'workflow:create': true,
        'workflow:update': true,
        'workflow:delete': true,
      },
    },
    subscription: makeSubscription(tenantId, {
      features: {
        cloud_sync: true,
        cloud_media: true,
        bulk_campaigns: true,
        ai: true,
        plugins_webhooks: webhooks,
        team_portal: true,
      },
    }),
  };
}

function makePersonalContact(id: string, name: string) {
  return {
    id,
    contactInfo: {
      id,
      name,
      phone: id.split('@')[0],
      serverName: 'Personal',
      isWAContact: true,
      isMyContact: true,
      hasChat: true,
      spam: false,
      isContactBlocked: false,
    } as any,
    customData: { customTags: [] } as any,
    isActive: true,
  };
}

function buildLinearGraph(middleNodes: Array<{ id: string; type: string; data?: Record<string, any> }>) {
  const nodes = [
    { id: 'start', type: WORKFLOW_NODE_TYPES.START, position: { x: 0, y: 0 }, data: {} },
    ...middleNodes.map((node, index) => ({
      id: node.id,
      type: node.type,
      position: { x: (index + 1) * 200, y: 0 },
      data: node.data || {},
    })),
    { id: 'end', type: WORKFLOW_NODE_TYPES.END, position: { x: (middleNodes.length + 1) * 200, y: 0 }, data: {} },
  ];
  const edges = nodes.slice(0, -1).map((node, index) => ({
    id: `edge_${node.id}_${nodes[index + 1].id}`,
    source: node.id,
    target: nodes[index + 1].id,
  }));
  return { version: 1, nodes, edges };
}

async function seedAction(dbUserId: string, id: string, config: Record<string, any>) {
  const db = getDatabaseForUser(dbUserId);
  await db.actions.put({
    id,
    name: id,
    action: JSON.stringify(config),
    checked: 1,
    icon: '',
    label: 'frontend',
    description: '',
    isDefault: false,
    priority: 1,
  });
}

async function seedContacts(dbUserId: string, contacts: Array<[string, string]>) {
  const db = getDatabaseForUser(dbUserId);
  for (const [id, name] of contacts) {
    await db.contacts.put(makePersonalContact(id, name));
  }
  invalidateContactCache();
}

function mockJsonResponse(data: any): Response {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null),
    },
    json: async () => ({ code: 0, data }),
    text: async () => JSON.stringify({ code: 0, data }),
  } as unknown as Response;
}

describe('workflowService session guard', () => {
  let wsA: string;
  let wsB: string;
  let sentTo: string[];
  let messageDelayCount: number;
  let onMessageDelay: (() => void | Promise<void>) | null;
  let onFlowDelay: (() => void | Promise<void>) | null;

  beforeEach(async () => {
    useLocalDataProvider();
    invalidateContactCache();

    wsA = uniqueDbId('flow-ws-a');
    wsB = uniqueDbId('flow-ws-b');
    sentTo = [];
    messageDelayCount = 0;
    onMessageDelay = null;
    onFlowDelay = null;

    await initializeDatabase(wsB, { skipDefaults: true });
    await initializeDatabase(wsA, { skipDefaults: true });

    vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined);
    vi.spyOn(websocketService, 'disconnect').mockImplementation(() => {});
    vi.spyOn(websocketService, 'isConnected').mockReturnValue(false);

    vi.spyOn(whatsappService, 'request').mockImplementation(async (apiType: string, payload?: any) => {
      if (apiType === 'SEND_MESSAGE') {
        sentTo.push(payload.contactId);
        return { messageSendResult: 'OK', id: `msg-${sentTo.length}` };
      }
      return { success: true };
    });

    vi.spyOn(integrationService, 'getAction').mockResolvedValue({ id: 'act-1', inputs: ['user.id', 'user.name'] } as any);
    vi.spyOn(integrationService, 'runAction').mockResolvedValue({ runId: 'run-1', output: { ok: true }, durationMs: 1 });

    // Accelerate real SendCampaignMessage pacing (10000..14999ms) and 2000ms Flow delays
    // without disturbing Dexie 0ms timers or apiClient 15000ms abort timeouts.
    const realSetTimeout = globalThis.setTimeout.bind(globalThis);
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: any, ms?: number, ...args: any[]) => {
      if (ms === 2000) {
        const hook = onFlowDelay;
        onFlowDelay = null;
        return realSetTimeout(() => {
          void Promise.resolve()
            .then(() => hook?.())
            .finally(() => fn(...args));
        }, 0);
      }
      if (typeof ms === 'number' && ms >= 10000 && ms < 15000) {
        messageDelayCount += 1;
        const hook = onMessageDelay;
        onMessageDelay = null;
        return realSetTimeout(() => {
          void Promise.resolve()
            .then(() => hook?.())
            .finally(() => fn(...args));
        }, 0);
      }
      return realSetTimeout(fn, ms, ...args);
    }) as typeof globalThis.setTimeout);
  });

  afterEach(async () => {
    authService.logout();
    authService.cleanup();
    invalidateContactCache();
    await closeAllDatabases();
    vi.restoreAllMocks();
  });

  it('stops between two recipients on sign-out, sends nothing to the second, and pauses the local campaign', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10));
    await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
    await seedAction(wsA, 'flow-signout', { customMessage: 'Hello {name}' });

    onMessageDelay = () => {
      authService.logout();
    };

    const result = await workflowService.executeWorkflow('flow-signout', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(result.code).toBe(-1);
    expect(sentTo).toEqual(['111@c.us']);

    const campaignsA = await getDatabaseForUser(wsA).campaigns.toArray();
    expect(campaignsA).toHaveLength(1);
    expect(campaignsA[0].status).toBe('paused');
    expect(campaignsA[0].pausedAt).toBeInstanceOf(Date);
  });

  it('stops between two recipients on account switch, pauses original campaign, and writes nothing to the new workspace', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10));
    await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
    await seedContacts(wsB, [['111@c.us', 'Alice B'], ['222@c.us', 'Bob B']]);
    await seedAction(wsA, 'flow-switch', {
      workflowGraph: buildLinearGraph([
        { id: 'msg-1', type: WORKFLOW_NODE_TYPES.MESSAGE, data: { customMessage: 'Hi {name}' } },
        { id: 'hook-1', type: WORKFLOW_NODE_TYPES.WEBHOOK, data: { actionId: 'act-1' } },
      ]),
    });

    onMessageDelay = () => {
      authService._applyAuthenticatedSession(makeSession(2, 20));
      switchUserDatabase(wsB);
      invalidateContactCache();
    };

    const result = await workflowService.executeWorkflow('flow-switch', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(result.code).toBe(-1);
    expect(sentTo).toEqual(['111@c.us']);
    expect(integrationService.runAction).not.toHaveBeenCalled();

    const campaignsA = await getDatabaseForUser(wsA).campaigns.toArray();
    expect(campaignsA).toHaveLength(1);
    expect(campaignsA[0].status).toBe('paused');
    expect(campaignsA[0].pausedAt).toBeInstanceOf(Date);

    const campaignsB = await getDatabaseForUser(wsB).campaigns.toArray();
    expect(campaignsB).toHaveLength(0);
  });

  it('does not write a failed result to the new workspace when the session changes during sendWhatsAppMessage contact lookup', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10));
    await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
    await seedContacts(wsB, [['222@c.us', 'Bob B']]);
    await seedAction(wsA, 'flow-lookup-switch', { customMessage: 'Hello {name}' });

    const originalGet = contactService.get.bind(contactService);
    vi.spyOn(contactService, 'get').mockImplementation(async (id: string) => {
      const contact = await originalGet(id);
      if (id === '222@c.us') {
        authService._applyAuthenticatedSession(makeSession(2, 20));
        switchUserDatabase(wsB);
        invalidateContactCache();
      }
      return contact;
    });

    const result = await workflowService.executeWorkflow('flow-lookup-switch', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(result.code).toBe(-1);
    expect(sentTo).toEqual(['111@c.us']);

    const campaignsB = await getDatabaseForUser(wsB).campaigns.toArray();
    expect(campaignsB).toHaveLength(0);

    const campaignsA = await getDatabaseForUser(wsA).campaigns.toArray();
    expect(campaignsA).toHaveLength(1);
    expect(campaignsA[0].status).toBe('paused');
    const resultsMap = campaignsA[0].contactResults as Record<string, Array<{ status: string }>>;
    expect(resultsMap['222@c_$_us'][0].status).toBe('pending');
  });

  it('stops after a delay node when the session changes during the delay', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10));
    await seedContacts(wsA, [['111@c.us', 'Alice']]);
    const confirmSpy = vi.spyOn(whatsappService, 'requestContent').mockResolvedValue({ confirmed: true });

    await seedAction(wsA, 'flow-delay', {
      workflowGraph: buildLinearGraph([
        { id: 'delay-1', type: WORKFLOW_NODE_TYPES.DELAY, data: { duration: 2, unit: 'seconds' } },
        { id: 'confirm-1', type: WORKFLOW_NODE_TYPES.CONFIRM, data: { title: 'Continue?' } },
        { id: 'msg-1', type: WORKFLOW_NODE_TYPES.MESSAGE, data: { customMessage: 'After delay' } },
        { id: 'hook-1', type: WORKFLOW_NODE_TYPES.WEBHOOK, data: { actionId: 'act-1' } },
      ]),
    });

    onFlowDelay = () => {
      authService.logout();
    };

    const result = await workflowService.executeWorkflow('flow-delay', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(result.code).toBe(-1);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(sentTo).toEqual([]);
    expect(integrationService.runAction).not.toHaveBeenCalled();
    expect(await getDatabaseForUser(wsA).campaigns.toArray()).toHaveLength(0);
  });

  it('stops after a confirmation node when the session changes during confirmation and omits the guard from its payload', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10));
    await seedContacts(wsA, [['111@c.us', 'Alice']]);
    await seedContacts(wsB, [['111@c.us', 'Alice B']]);

    let confirmPayload: Record<string, any> | undefined;
    vi.spyOn(whatsappService, 'requestContent').mockImplementation(async (_type: string, payload?: any) => {
      confirmPayload = payload;
      authService._applyAuthenticatedSession(makeSession(2, 20));
      switchUserDatabase(wsB);
      invalidateContactCache();
      return { confirmed: true };
    });

    await seedAction(wsA, 'flow-confirm', {
      workflowGraph: buildLinearGraph([
        { id: 'confirm-1', type: WORKFLOW_NODE_TYPES.CONFIRM, data: { title: 'Confirm send' } },
        { id: 'msg-1', type: WORKFLOW_NODE_TYPES.MESSAGE, data: { customMessage: 'After confirm' } },
      ]),
    });

    const result = await workflowService.executeWorkflow('flow-confirm', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(result.code).toBe(-1);
    expect(sentTo).toEqual([]);
    expect(await getDatabaseForUser(wsA).campaigns.toArray()).toHaveLength(0);
    expect(await getDatabaseForUser(wsB).campaigns.toArray()).toHaveLength(0);
    expect(confirmPayload).toBeDefined();
    expect(confirmPayload).not.toHaveProperty('session');
    expect(confirmPayload).not.toHaveProperty('dispatchSession');
    expect(confirmPayload).not.toHaveProperty('assertCurrent');
  });

  it('stops a linked Flow and later parent steps when the session changes inside the linked Flow', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10));
    await seedContacts(wsA, [['111@c.us', 'Alice']]);

    await seedAction(wsA, 'child-flow', {
      workflowGraph: buildLinearGraph([
        { id: 'child-delay', type: WORKFLOW_NODE_TYPES.DELAY, data: { duration: 2, unit: 'seconds' } },
        { id: 'child-msg', type: WORKFLOW_NODE_TYPES.MESSAGE, data: { customMessage: 'Child message' } },
      ]),
    });
    await seedAction(wsA, 'parent-flow', {
      workflowGraph: buildLinearGraph([
        { id: 'link-1', type: WORKFLOW_NODE_TYPES.WORKFLOW, data: { workflowId: 'child-flow' } },
        { id: 'parent-hook', type: WORKFLOW_NODE_TYPES.WEBHOOK, data: { actionId: 'act-1' } },
      ]),
    });

    onFlowDelay = () => {
      authService.logout();
    };

    const result = await workflowService.executeWorkflow('parent-flow', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(result.code).toBe(-1);
    expect(sentTo).toEqual([]);
    expect(integrationService.runAction).not.toHaveBeenCalled();
    expect(await getDatabaseForUser(wsA).campaigns.toArray()).toHaveLength(0);
  });

  it('reuses the outermost session for linked Flows so a change right before or while loading the linked Flow stops it', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10));
    await seedContacts(wsA, [['111@c.us', 'Alice']]);
    await seedContacts(wsB, [['111@c.us', 'Alice B']]);

    await seedAction(wsA, 'child-msg-flow', { customMessage: 'Nested send' });
    await seedAction(wsB, 'child-msg-flow', { customMessage: 'Nested send in B' });
    await seedAction(wsA, 'parent-pre-link', {
      workflowGraph: buildLinearGraph([
        { id: 'hook-1', type: WORKFLOW_NODE_TYPES.WEBHOOK, data: { actionId: 'act-1' } },
        { id: 'link-1', type: WORKFLOW_NODE_TYPES.WORKFLOW, data: { workflowId: 'child-msg-flow' } },
      ]),
    });

    const me = { id: 'me@c.us', name: 'Me' };
    vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue(me as any);
    let sent: Record<string, any> | undefined;
    vi.spyOn(integrationService, 'runAction').mockImplementation(async (_id, input) => {
      sent = input;
      authService._applyAuthenticatedSession(makeSession(2, 20));
      switchUserDatabase(wsB);
      invalidateContactCache();
      return { runId: 'run-1', output: { ok: true }, durationMs: 1 };
    });

    const result = await workflowService.executeWorkflow('parent-pre-link', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(result.code).toBe(-1);
    expect(sentTo).toEqual([]);
    expect(await getDatabaseForUser(wsA).campaigns.toArray()).toHaveLength(0);
    expect(await getDatabaseForUser(wsB).campaigns.toArray()).toHaveLength(0);
    // Only the values the action asks for are sent.
    expect(sent).toEqual({ user: me });

    // Also verify a change while reading the linked Flow action itself is caught.
    authService._applyAuthenticatedSession(makeSession(1, 10));
    switchUserDatabase(wsA);
    invalidateContactCache();
    await seedAction(wsA, 'parent-direct-link', {
      workflowGraph: buildLinearGraph([
        { id: 'link-2', type: WORKFLOW_NODE_TYPES.WORKFLOW, data: { workflowId: 'child-msg-flow' } },
      ]),
    });

    const originalGetAction = hybridDataProvider.actions.get.bind(hybridDataProvider.actions);
    vi.spyOn(hybridDataProvider.actions, 'get').mockImplementation(async (id: string) => {
      if (id === 'child-msg-flow') {
        authService._applyAuthenticatedSession(makeSession(2, 20));
        switchUserDatabase(wsB);
        invalidateContactCache();
      }
      return originalGetAction(id);
    });

    const result2 = await workflowService.executeWorkflow('parent-direct-link', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(result2.code).toBe(-1);
    expect(sentTo).toEqual([]);
    expect(await getDatabaseForUser(wsA).campaigns.toArray()).toHaveLength(0);
    expect(await getDatabaseForUser(wsB).campaigns.toArray()).toHaveLength(0);
  });

  it('stops before creating a campaign when the session changes during contact or template reads', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10));
    await seedContacts(wsA, [['111@c.us', 'Alice']]);
    await seedContacts(wsB, [['111@c.us', 'Alice B']]);
    await getDatabaseForUser(wsA).messages.put({
      id: 'tpl-1',
      template: 'T1',
      subject: 'T1',
      content: 'Template content',
      isActive: true,
    });
    await getDatabaseForUser(wsB).messages.put({
      id: 'tpl-1',
      template: 'T1',
      subject: 'T1',
      content: 'Template content B',
      isActive: true,
    });
    await seedAction(wsA, 'flow-template', { messageTemplateId: 'tpl-1' });

    const originalListContacts = contactService.list.bind(contactService);
    const listContactsSpy = vi.spyOn(contactService, 'list').mockImplementationOnce(async (filter) => {
      const rows = await originalListContacts(filter);
      authService._applyAuthenticatedSession(makeSession(2, 20));
      switchUserDatabase(wsB);
      invalidateContactCache();
      return rows;
    });

    const afterContactRead = await workflowService.executeWorkflow('flow-template', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(afterContactRead.code).toBe(-1);
    expect(sentTo).toEqual([]);
    expect(await getDatabaseForUser(wsA).campaigns.toArray()).toHaveLength(0);
    expect(await getDatabaseForUser(wsB).campaigns.toArray()).toHaveLength(0);
    listContactsSpy.mockRestore();

    // Now switch during template read (messageService.list).
    authService._applyAuthenticatedSession(makeSession(1, 10));
    switchUserDatabase(wsA);
    invalidateContactCache();

    const originalListMessages = messageService.list.bind(messageService);
    vi.spyOn(messageService, 'list').mockImplementationOnce(async () => {
      const rows = await originalListMessages();
      authService._applyAuthenticatedSession(makeSession(2, 20));
      switchUserDatabase(wsB);
      invalidateContactCache();
      return rows;
    });

    const afterTemplateRead = await workflowService.executeWorkflow('flow-template', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(afterTemplateRead.code).toBe(-1);
    expect(sentTo).toEqual([]);
    expect(await getDatabaseForUser(wsA).campaigns.toArray()).toHaveLength(0);
    expect(await getDatabaseForUser(wsB).campaigns.toArray()).toHaveLength(0);
  });

  it('does not stop a Flow run on token refresh, plan refresh, or permission refresh in the same session', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10));
    await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
    await seedAction(wsA, 'flow-refresh', { customMessage: 'Hello {name}' });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh-token')) {
        return mockJsonResponse({
          token: 'jwt-user-1-refreshed',
          refreshRequired: true,
          expiresAt: Math.floor(Date.now() / 1000) + 7200,
        });
      }
      if (url.endsWith('/billing/subscription')) {
        return mockJsonResponse(
          makeSubscription(10, {
            planCode: 'pro',
            effectivePlanCode: 'pro',
            planName: 'Pro',
          })
        );
      }
      if (url.endsWith('/auth/permissions')) {
        return mockJsonResponse({
          pages: { workflow: true, 'bulk-message': false },
          operations: { 'workflow:create': true, 'bulk-message:send': false },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    let refreshOutcome: string | undefined;
    let refreshedPlan: string | undefined;
    onMessageDelay = async () => {
      refreshOutcome = await apiClient.refreshTokenIfNeeded();
      const snapshot = await billingService.getSubscription();
      refreshedPlan = snapshot?.planCode;
      await authService.getPermissions();
    };

    const result = await workflowService.executeWorkflow('flow-refresh', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(refreshOutcome).toBe('complete');
    expect(refreshedPlan).toBe('pro');
    expect(result.code).toBe(0);
    expect(sentTo).toEqual(['111@c.us', '222@c.us']);
    expect(apiClient.getAuthToken()).toBe('jwt-user-1-refreshed');

    const campaignsA = await getDatabaseForUser(wsA).campaigns.toArray();
    expect(campaignsA).toHaveLength(1);
    expect(campaignsA[0].status).toBe('completed');
  });

  it('allows a role with Flows but without bulk-message:send to send from a Flow', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10, { roleBulkSend: false, webhooks: false }));
    await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
    await seedAction(wsA, 'flow-no-bulk-perm', { customMessage: 'Hello {name}' });

    expect(captureBulkSession().current()).toBe(false);
    expect(captureWorkflowSession().current()).toBe(true);

    const result = await workflowService.executeWorkflow('flow-no-bulk-perm', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(result.code).toBe(0);
    expect(sentTo).toEqual(['111@c.us', '222@c.us']);

    const campaignsA = await getDatabaseForUser(wsA).campaigns.toArray();
    expect(campaignsA).toHaveLength(1);
    expect(campaignsA[0].status).toBe('completed');
  });

  it('localClaimRecovery pauses a running Flow row without resumedAt while keeping scheduled resumedAt matching intact', async () => {
    const dbA = getDatabaseForUser(wsA);
    const resumedAt = new Date('2026-12-22T10:00:00.000Z');
    const otherResumedAt = new Date('2026-12-22T10:05:00.000Z');

    await dbA.campaigns.bulkPut([
      {
        id: 'flow-running',
        name: 'Flow Running',
        messageId: null,
        contactIds: ['111@c.us'],
        status: 'running',
      },
      {
        id: 'flow-resumed-later',
        name: 'Flow Resumed Later',
        messageId: null,
        contactIds: ['111@c.us'],
        status: 'running',
        resumedAt: otherResumedAt,
      },
      {
        id: 'sched-running',
        name: 'Scheduled Running',
        messageId: null,
        contactIds: ['111@c.us'],
        status: 'running',
        resumedAt,
      },
    ]);

    const recoverFlow = localClaimRecovery();
    const recoverSchedMismatch = localClaimRecovery('sched-running', otherResumedAt);
    const recoverSchedMatch = localClaimRecovery('sched-running', resumedAt);

    // Switch active DB to Workspace B before invoking recovery.
    switchUserDatabase(wsB);

    await recoverFlow?.('flow-running');
    await recoverFlow?.('flow-resumed-later');
    await recoverSchedMismatch?.();
    expect((await dbA.campaigns.get('sched-running'))?.status).toBe('running');

    await recoverSchedMatch?.();

    expect((await dbA.campaigns.get('flow-running'))?.status).toBe('paused');
    expect((await dbA.campaigns.get('flow-resumed-later'))?.status).toBe('running');
    expect((await dbA.campaigns.get('sched-running'))?.status).toBe('paused');
    expect(await getDatabaseForUser(wsB).campaigns.toArray()).toHaveLength(0);
  });

  it('keeps running on same-account re-authentication during a delay step and between recipients while captureBulkSession invalidates', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10, { token: 'jwt-initial' }));
    const initialGeneration = authService.getSessionGeneration();
    const bulkBeforeRun = captureBulkSession();
    const flowBeforeRun = captureWorkflowSession();
    let bulkBeforeSecondRecipient: ReturnType<typeof captureBulkSession> | undefined;

    await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
    await seedAction(wsA, 'flow-same-account-reauth', {
      workflowGraph: buildLinearGraph([
        { id: 'delay-1', type: WORKFLOW_NODE_TYPES.DELAY, data: { duration: 2, unit: 'seconds' } },
        { id: 'msg-1', type: WORKFLOW_NODE_TYPES.MESSAGE, data: { customMessage: 'Hello {name}' } },
      ]),
    });

    onFlowDelay = () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, { token: 'jwt-reauth-delay' }));
      expect(bulkBeforeRun.current()).toBe(false);
      expect(flowBeforeRun.current()).toBe(true);
      bulkBeforeSecondRecipient = captureBulkSession();
    };

    onMessageDelay = () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, { token: 'jwt-reauth-between' }));
      expect(bulkBeforeSecondRecipient?.current()).toBe(false);
      expect(flowBeforeRun.current()).toBe(true);
    };

    const result = await workflowService.executeWorkflow('flow-same-account-reauth', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(result.code).toBe(0);
    expect(sentTo).toEqual(['111@c.us', '222@c.us']);
    expect(authService.getSessionGeneration()).toBe(initialGeneration + 2);
    expect(bulkBeforeRun.current()).toBe(false);
    expect(bulkBeforeSecondRecipient?.current()).toBe(false);
    expect(flowBeforeRun.current()).toBe(true);

    const campaignsA = await getDatabaseForUser(wsA).campaigns.toArray();
    expect(campaignsA).toHaveLength(1);
    expect(campaignsA[0].status).toBe('completed');
  });

  it('still stops on sign-out, a different user in the same workspace, or the same user in a different workspace', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10));
    const sessionForSignOut = captureWorkflowSession();
    authService.logout();
    expect(sessionForSignOut.current()).toBe(false);

    authService._applyAuthenticatedSession(makeSession(1, 10));
    const sessionForDifferentUser = captureWorkflowSession();
    authService._applyAuthenticatedSession(makeSession(2, 10));
    expect(sessionForDifferentUser.current()).toBe(false);

    authService._applyAuthenticatedSession(makeSession(1, 10));
    const sessionForDifferentTenant = captureWorkflowSession();
    authService._applyAuthenticatedSession(makeSession(1, 20));
    expect(sessionForDifferentTenant.current()).toBe(false);

    // Different user in the same workspace stops an in-flight Flow between recipients.
    authService._applyAuthenticatedSession(makeSession(1, 10));
    await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
    await seedAction(wsA, 'flow-identity-change', { customMessage: 'Hello {name}' });

    onMessageDelay = () => {
      authService._applyAuthenticatedSession(makeSession(2, 10));
    };

    const diffUserResult = await workflowService.executeWorkflow('flow-identity-change', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(diffUserResult.code).toBe(-1);
    expect(sentTo).toEqual(['111@c.us']);

    // Same user in a different workspace also stops an in-flight Flow between recipients.
    sentTo = [];
    authService._applyAuthenticatedSession(makeSession(1, 10));
    onMessageDelay = () => {
      authService._applyAuthenticatedSession(makeSession(1, 20));
    };

    const diffTenantResult = await workflowService.executeWorkflow('flow-identity-change', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(diffTenantResult.code).toBe(-1);
    expect(sentTo).toEqual(['111@c.us']);

    const campaignsA = await getDatabaseForUser(wsA).campaigns.toArray();
    expect(campaignsA).toHaveLength(2);
    expect(campaignsA.every(campaign => campaign.status === 'paused')).toBe(true);
  });

  it('stops a multi-media Flow at the first file after a session change with no later download or delay', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10));
    await seedContacts(wsA, [['111@c.us', 'Alice']]);
    await getDatabaseForUser(wsA).messages.put({
      id: 'tpl-media-3',
      template: 'Media Pack',
      subject: 'Media Pack',
      content: JSON.stringify({
        messageType: 'media',
        mediaFiles: [
          { id: 'm1', type: 'image/png', name: 'first.png', data: 'https://cdn.example.com/1.png', caption: 'First' },
          { id: 'm2', type: 'image/png', name: 'second.png', data: 'https://cdn.example.com/2.png', caption: 'Second' },
          { id: 'm3', type: 'image/png', name: 'third.png', data: 'https://cdn.example.com/3.png', caption: 'Third' },
        ],
      }),
      isActive: true,
    });
    await seedAction(wsA, 'flow-media-3', { messageTemplateId: 'tpl-media-3' });

    const sentFiles: string[] = [];
    const fetchedUrls: string[] = [];
    let logoutOnFirstDownload = true;

    vi.spyOn(whatsappService, 'request').mockImplementation(async (apiType: string, payload?: any) => {
      if (apiType === 'SEND_FILE_MESSAGE') {
        sentFiles.push(payload.file?.name || '');
        return { messageSendResult: 'OK', id: `media-msg-${sentFiles.length}` };
      }
      return { success: true };
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (logoutOnFirstDownload && url === 'https://cdn.example.com/1.png') {
        authService.logout();
      }
      return {
        ok: true,
        status: 200,
        blob: async () => new Blob(['img'], { type: 'image/png' }),
      } as unknown as Response;
    });

    // Case 1: session changes while downloading the first file -> stops at file 1 with no later download or delay.
    const firstResult = await workflowService.executeWorkflow('flow-media-3', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(firstResult.code).toBe(-1);
    expect(sentFiles).toEqual([]);
    expect(fetchedUrls).toEqual(['https://cdn.example.com/1.png']);
    expect(messageDelayCount).toBe(0);

    const campaignsAfterFirst = await getDatabaseForUser(wsA).campaigns.toArray();
    expect(campaignsAfterFirst).toHaveLength(1);
    expect(campaignsAfterFirst[0].status).toBe('paused');
    const firstResultsMap = campaignsAfterFirst[0].contactResults as Record<string, Array<{ status: string }>>;
    expect(firstResultsMap['111@c_$_us'].map(entry => entry.status)).toEqual(['pending', 'pending', 'pending']);

    // Case 2: file 1 succeeds and session changes during the delay before file 2 ->
    // stops at file 2 without downloading or sending it, and without another delay.
    logoutOnFirstDownload = false;
    sentFiles.length = 0;
    fetchedUrls.length = 0;
    messageDelayCount = 0;
    authService._applyAuthenticatedSession(makeSession(1, 10));
    onMessageDelay = () => {
      authService.logout();
    };

    const secondResult = await workflowService.executeWorkflow('flow-media-3', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(secondResult.code).toBe(-1);
    expect(sentFiles).toEqual(['first.png']);
    expect(fetchedUrls).toEqual(['https://cdn.example.com/1.png']);
    expect(messageDelayCount).toBe(1);

    const campaignsAfterSecond = await getDatabaseForUser(wsA).campaigns.toArray();
    expect(campaignsAfterSecond).toHaveLength(2);
    expect(campaignsAfterSecond.every(campaign => campaign.status === 'paused')).toBe(true);
  });

  it('never reports success from a flat action when the session becomes non-current before executeAction returns', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10));
    await seedContacts(wsA, [['111@c.us', 'Alice']]);
    await seedAction(wsA, 'flow-flat-stop', { customMessage: 'Hello {name}' });

    vi.spyOn(SendCampaignMessage.prototype, 'process').mockImplementationOnce(async function (this: any) {
      authService.logout();
      return this.campaign;
    });

    const result = await workflowService.executeWorkflow('flow-flat-stop', {
      chatId: '111@c.us',
      incomingMessage: null,
    });

    expect(result.code).toBe(-1);
    const campaignsA = await getDatabaseForUser(wsA).campaigns.toArray();
    expect(campaignsA).toHaveLength(1);
    expect(campaignsA[0].status).toBe('paused');
  });

  it('localClaimRecovery does not change completed, cancelled, or already paused rows', async () => {
    const dbA = getDatabaseForUser(wsA);
    const completedAt = new Date('2026-12-22T08:00:00.000Z');
    const existingPausedAt = new Date('2026-12-22T09:00:00.000Z');
    const resumedAt = new Date('2026-12-22T10:00:00.000Z');

    await dbA.campaigns.bulkPut([
      {
        id: 'flow-completed',
        name: 'Flow Completed',
        messageId: null,
        contactIds: ['111@c.us'],
        status: 'completed',
        completedAt,
      },
      {
        id: 'flow-cancelled',
        name: 'Flow Cancelled',
        messageId: null,
        contactIds: ['111@c.us'],
        status: 'cancelled',
      },
      {
        id: 'flow-paused',
        name: 'Flow Already Paused',
        messageId: null,
        contactIds: ['111@c.us'],
        status: 'paused',
        pausedAt: existingPausedAt,
      },
      {
        id: 'sched-completed',
        name: 'Scheduled Completed',
        messageId: null,
        contactIds: ['111@c.us'],
        status: 'completed',
        resumedAt,
        completedAt,
      },
      {
        id: 'sched-cancelled',
        name: 'Scheduled Cancelled',
        messageId: null,
        contactIds: ['111@c.us'],
        status: 'cancelled',
        resumedAt,
      },
      {
        id: 'sched-paused',
        name: 'Scheduled Already Paused',
        messageId: null,
        contactIds: ['111@c.us'],
        status: 'paused',
        resumedAt,
        pausedAt: existingPausedAt,
      },
    ]);

    const recoverFlow = localClaimRecovery();
    const recoverSchedCompleted = localClaimRecovery('sched-completed', resumedAt);
    const recoverSchedCancelled = localClaimRecovery('sched-cancelled', resumedAt);
    const recoverSchedPaused = localClaimRecovery('sched-paused', resumedAt);

    switchUserDatabase(wsB);

    await recoverFlow?.('flow-completed');
    await recoverFlow?.('flow-cancelled');
    await recoverFlow?.('flow-paused');
    await recoverSchedCompleted?.();
    await recoverSchedCancelled?.();
    await recoverSchedPaused?.();

    const flowCompleted = await dbA.campaigns.get('flow-completed');
    expect(flowCompleted?.status).toBe('completed');
    expect(flowCompleted?.completedAt?.getTime()).toBe(completedAt.getTime());
    expect(flowCompleted?.pausedAt).toBeUndefined();

    const flowCancelled = await dbA.campaigns.get('flow-cancelled');
    expect(flowCancelled?.status).toBe('cancelled');
    expect(flowCancelled?.pausedAt).toBeUndefined();

    const flowPaused = await dbA.campaigns.get('flow-paused');
    expect(flowPaused?.status).toBe('paused');
    expect(flowPaused?.pausedAt?.getTime()).toBe(existingPausedAt.getTime());

    const schedCompleted = await dbA.campaigns.get('sched-completed');
    expect(schedCompleted?.status).toBe('completed');
    expect(schedCompleted?.completedAt?.getTime()).toBe(completedAt.getTime());
    expect(schedCompleted?.pausedAt).toBeUndefined();

    const schedCancelled = await dbA.campaigns.get('sched-cancelled');
    expect(schedCancelled?.status).toBe('cancelled');
    expect(schedCancelled?.pausedAt).toBeUndefined();

    const schedPaused = await dbA.campaigns.get('sched-paused');
    expect(schedPaused?.status).toBe('paused');
    expect(schedPaused?.pausedAt?.getTime()).toBe(existingPausedAt.getTime());

    expect(await getDatabaseForUser(wsB).campaigns.toArray()).toHaveLength(0);
  });

  it('a Flow started from a result window passes the original message to its action', async () => {
    authService._applyAuthenticatedSession(makeSession(1, 10));
    switchUserDatabase(wsA);
    invalidateContactCache();
    await seedAction(wsA, 'next-flow', { actionId: 'act-1' });
    vi.spyOn(integrationService, 'getAction').mockResolvedValue({
      id: 'act-1', inputs: ['message.id', 'message.text', 'message.at'],
    } as any);

    const result = await workflowService.executeWorkflow('next-flow', {
      chatId: '111@c.us',
      incomingMessage: 'Text edited in the window',
      originalMessage: { id: 'm1', type: 'chat', body: 'Hello', timestamp: 1_700_000_000 },
    });

    expect(result.code).toBe(0);
    const [, input] = vi.mocked(integrationService.runAction).mock.calls.at(-1)!;
    expect(input).toEqual({ message: { id: 'm1', text: 'Hello', at: 1_700_000_000_000 } });
  });
});
