import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WAProService } from '../../content/services/WAProService';
import { packagedChat } from '../../scripts/wa-js-send-fixture.mjs';
import { workflowService } from '../../src/services/workflowService';
import { APIError, apiClient } from '../../src/services/apiClient';
import { isDispatching } from '../../src/services/bulkDispatchSession';
import workflowSchedulerService from '../../src/services/workflowSchedulerService';
import todoSchedulerService from '../../src/services/todoSchedulerService';
import { authService, type IdentifyUserResponse } from '../../src/services/authService';
import {
  billingService,
  cacheSubscriptionSnapshot,
  type SubscriptionSnapshot,
} from '../../src/services/billingService';
import { websocketService } from '../../src/services/websocketService';
import { integrationService } from '../../src/services/integrationService';
import whatsappService from '../../src/services/whatsapp';
import { useLocalDataProvider } from '../../src/services/dataProvider';
import {
  closeAllDatabases,
  getDatabaseForUser,
  initializeDatabase,
  switchUserDatabase,
} from '../../src/utils/database';
import { invalidateContactCache } from '../../src/utils/database/contactCache';
import { WORKFLOW_NODE_TYPES } from '../../src/pages/Workflows/utils/workflowGraph';
import {
  flowPlanDeniedMessage,
  getFlowPlanDecision,
  isWorkflowPlanUnknownResult,
  resetFlowAccessPrompts,
  WORKFLOW_PLAN_UNKNOWN,
  WORKFLOW_PLAN_UNKNOWN_CODE,
} from '../../src/pages/Workflows/utils/workflowAccess';
import { translations } from '../../src/i18n/translations';

// WhatsApp has reported all chats.
vi.mock('../../src/services/chatsKnown', async (original) => ({ ...(await original<object>()), areChatsKnown: () => true, waitForChats: async () => true }));

let testDbCounter = 0;

function uniqueDbId(prefix: string): string {
  testDbCounter += 1;
  return `${prefix}-${Date.now()}-${testDbCounter}`;
}

function createJwtWithExp(exp: number, extra: Record<string, unknown> = {}): string {
  const encode = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ exp, ...extra })}.signature`;
}

type PlanKind = 'free' | 'trial' | 'pro' | 'business' | 'unverified';

function makeSubscription(
  tenantId: number,
  plan: PlanKind,
  overrides: Partial<SubscriptionSnapshot> = {}
): SubscriptionSnapshot {
  const isFree = plan === 'free' || plan === 'unverified';
  const isBusiness = plan === 'business';
  const isTrial = plan === 'trial';
  const planCode = plan === 'free' ? 'free' : isBusiness ? 'business' : 'pro';
  const effectivePlanCode = isFree ? 'free' : planCode;
  const futureTrialEnd = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  return {
    tenantId,
    planCode,
    effectivePlanCode,
    planName: isBusiness ? 'Business' : planCode === 'pro' ? 'Pro' : 'Free',
    status: isTrial ? 'trialing' : plan === 'free' ? 'expired' : 'active',
    billingInterval: 'month',
    seatLimit: isBusiness ? 3 : 1,
    seatsUsed: 1,
    aiCreditsLimit: isBusiness ? 10000 : plan === 'free' ? 50 : 2000,
    aiCreditsUsed: 0,
    aiCreditsRemaining: isBusiness ? 10000 : plan === 'free' ? 50 : 2000,
    storageLimitMb: isBusiness ? 10240 : plan === 'free' ? 100 : 2048,
    periodKey: '2026-12',
    trialEndsAt: isTrial ? futureTrialEnd : plan === 'free' ? '2026-12-01T00:00:00Z' : null,
    cancelAtPeriodEnd: false,
    hasStripeCustomer: !isFree && !isTrial,
    features: {
      cloud_sync: !isFree,
      cloud_media: !isFree,
      bulk_campaigns: !isFree,
      ai: !isFree,
      plugins_webhooks: isBusiness,
      team_portal: !isFree,
    },
    pages: {
      dashboard: true,
      contacts: true,
      'bulk-message': !isFree,
      'message-templates': true,
      workflow: !isFree,
      credentials: isBusiness,
      plugins: isBusiness,
      settings: true,
    },
    operations: {
      'bulk-message:send': !isFree,
      'bulk-message:create': !isFree,
      'workflow:create': !isFree,
      'workflow:update': !isFree,
      'workflow:delete': !isFree,
    },
    emailVerificationRequired: plan === 'unverified',
    ...overrides,
  };
}

function makeSession(
  userId: number,
  tenantId: number,
  plan: PlanKind,
  options: {
    roleWorkflow?: boolean;
    omitSubscription?: boolean;
    subscriptionOverrides?: Partial<SubscriptionSnapshot>;
  } = {}
): IdentifyUserResponse {
  const roleWorkflow = options.roleWorkflow ?? true;
  const isBusiness = plan === 'business';
  const subscription = options.omitSubscription
    ? undefined
    : makeSubscription(tenantId, plan, options.subscriptionOverrides);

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
    token: `jwt-user-${userId}-tenant-${tenantId}`,
    refreshToken: `refresh-user-${userId}-tenant-${tenantId}`,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    permissions: {
      pages: {
        dashboard: true,
        contacts: true,
        'bulk-message': true,
        'message-templates': true,
        workflow: roleWorkflow,
        credentials: isBusiness,
        plugins: isBusiness,
        settings: true,
      },
      operations: {
        'bulk-message:send': true,
        'bulk-message:create': true,
        'workflow:create': roleWorkflow,
        'workflow:update': roleWorkflow,
        'workflow:delete': roleWorkflow,
      },
    },
    subscription,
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

async function seedAction(
  dbUserId: string,
  id: string,
  config: Record<string, any>,
  overrides: { isDefault?: boolean; name?: string } = {}
) {
  const db = getDatabaseForUser(dbUserId);
  await db.actions.put({
    id,
    name: overrides.name ?? id,
    action: JSON.stringify(config),
    checked: 1,
    icon: '',
    label: 'frontend',
    description: '',
    isDefault: overrides.isDefault ?? false,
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

async function seedDueWorkflowTodo(dbUserId: string, id: string, workflowId: string) {
  const db = getDatabaseForUser(dbUserId);
  await db.todos.put({
    id,
    title: `Todo ${id}`,
    completed: false,
    contactIds: ['111@c.us'],
    dueDate: new Date(Date.now() - 60_000),
    autoExecute: true,
    executed: false,
    executionConfig: {
      type: 'workflow',
      workflowId,
    },
  });
}

describe('Flow plan access, prompts, scheduler and to-do integration (#226)', () => {
  let wsA: string;
  let wsB: string;
  let sentTo: string[];
  let authPrompts: Array<Record<string, any>>;
  let upgradePrompts: Array<Record<string, any>>;
  let verifyPrompts: number;
  let onMessageDelay: (() => void | Promise<void>) | null;
  let onFlowDelay: (() => void | Promise<void>) | null;
  let removePromptListeners: () => void;

  beforeEach(async () => {
    useLocalDataProvider();
    resetFlowAccessPrompts();
    invalidateContactCache();

    wsA = uniqueDbId('plan-ws-a');
    wsB = uniqueDbId('plan-ws-b');
    sentTo = [];
    authPrompts = [];
    upgradePrompts = [];
    verifyPrompts = 0;
    onMessageDelay = null;
    onFlowDelay = null;

    const onOpenAuth = (event: Event) => authPrompts.push((event as CustomEvent).detail || {});
    const onOpenUpgrade = (event: Event) => upgradePrompts.push((event as CustomEvent).detail || {});
    const onOpenVerify = () => { verifyPrompts += 1; };
    window.addEventListener('billing:open-auth', onOpenAuth);
    window.addEventListener('billing:open-upgrade', onOpenUpgrade);
    window.addEventListener('billing:open-account-email', onOpenVerify);
    removePromptListeners = () => {
      window.removeEventListener('billing:open-auth', onOpenAuth);
      window.removeEventListener('billing:open-upgrade', onOpenUpgrade);
      window.removeEventListener('billing:open-account-email', onOpenVerify);
    };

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
    removePromptListeners();
    workflowSchedulerService.stop();
    todoSchedulerService.stop();
    authService.logout();
    authService.cleanup();
    resetFlowAccessPrompts();
    invalidateContactCache();
    await closeAllDatabases();
    vi.restoreAllMocks();
  });

  describe('entry points across account and plan states', () => {
    const startViaEntryPoint = async (
      entry: 'manual' | 'autoReply' | 'schedule' | 'todo',
      workflowId: string
    ) => {
      if (entry === 'manual') {
        return await workflowService.executeWorkflow(workflowId, {
          chatId: '111@c.us',
          incomingMessage: { id: 'm1', body: 'hi', chatId: '111@c.us', type: 'chat', timestamp: Date.now() } as any,
        });
      }
      if (entry === 'autoReply') {
        return await workflowService.executeWorkflow(workflowId, {
          chatId: '111@c.us',
          incomingMessage: { id: 'm1', body: 'hi', chatId: '111@c.us', type: 'chat', timestamp: Date.now() } as any,
          contextMessages: [],
          aiAgent: 1,
        });
      }
      if (entry === 'schedule') {
        await workflowSchedulerService.checkAndExecuteWorkflows();
        const stored = await getDatabaseForUser(wsA).actions.get(workflowId);
        const schedule = JSON.parse(String(stored?.action || '{}')).schedule;
        return { code: schedule?.failureCount ? -1 : 0, message: schedule?.lastError || '' };
      }
      await todoSchedulerService.checkAndExecuteTodos();
      const storedTodo = await getDatabaseForUser(wsA).todos.get('todo-1');
      return { code: storedTodo?.completed ? 0 : -1, message: storedTodo?.executionError || '' };
    };

    const entries: Array<'manual' | 'autoReply' | 'schedule' | 'todo'> = [
      'manual',
      'autoReply',
      'schedule',
      'todo',
    ];

    for (const entry of entries) {
      it(`refuses ${entry} start when signed out: no message, webhook, or campaign, and opens sign-in prompt`, async () => {
        authService.logout();
        await seedContacts(wsA, [['111@c.us', 'Alice']]);
        await seedAction(wsA, 'flow-entry', {
          workflowGraph: buildLinearGraph([
            { id: 'msg-1', type: WORKFLOW_NODE_TYPES.MESSAGE, data: { customMessage: 'Hello {name}' } },
            { id: 'hook-1', type: WORKFLOW_NODE_TYPES.WEBHOOK, data: { actionId: 'act-1' } },
          ]),
          schedule: {
            enabled: true,
            intervalMinutes: 30,
            nextRunAt: new Date(Date.now() - 60_000).toISOString(),
          },
        });
        if (entry === 'todo') {
          await seedDueWorkflowTodo(wsA, 'todo-1', 'flow-entry');
        }

        const result = await startViaEntryPoint(entry, 'flow-entry');

        expect(result.code).toBe(-1);
        expect(result.message).toBe(translations.en.authRequiredFlows);
        expect(sentTo).toEqual([]);
        expect(integrationService.runAction).not.toHaveBeenCalled();
        expect(await getDatabaseForUser(wsA).campaigns.toArray()).toHaveLength(0);
        expect(authPrompts).toHaveLength(1);
        expect(authPrompts[0]).toMatchObject({ mode: 'register', noticeKey: 'authRequiredFlows' });
        expect(upgradePrompts).toHaveLength(0);
      });

      it(`refuses ${entry} start when plan ended (Free): no message, webhook, or campaign, and opens upgrade modal`, async () => {
        authService._applyAuthenticatedSession(makeSession(1, 10, 'free'));
        await seedContacts(wsA, [['111@c.us', 'Alice']]);
        await seedAction(wsA, 'flow-entry', {
          workflowGraph: buildLinearGraph([
            { id: 'msg-1', type: WORKFLOW_NODE_TYPES.MESSAGE, data: { customMessage: 'Hello {name}' } },
            { id: 'hook-1', type: WORKFLOW_NODE_TYPES.WEBHOOK, data: { actionId: 'act-1' } },
          ]),
          schedule: {
            enabled: true,
            intervalMinutes: 30,
            nextRunAt: new Date(Date.now() - 60_000).toISOString(),
          },
        });
        if (entry === 'todo') {
          await seedDueWorkflowTodo(wsA, 'todo-1', 'flow-entry');
        }

        const result = await startViaEntryPoint(entry, 'flow-entry');

        expect(result.code).toBe(-1);
        expect(result.message).toBe(translations.en.flowPlanUpgradeRequired);
        expect(sentTo).toEqual([]);
        expect(integrationService.runAction).not.toHaveBeenCalled();
        expect(await getDatabaseForUser(wsA).campaigns.toArray()).toHaveLength(0);
        expect(upgradePrompts).toHaveLength(1);
        expect(upgradePrompts[0]).toMatchObject({ code: 'UPGRADE_REQUIRED', feature: 'workflow' });
        expect(authPrompts).toHaveLength(0);
      });

      it.each<PlanKind>(['trial', 'pro', 'business'])(
        `allows ${entry} start on active %s plan`,
        async (plan) => {
          authService._applyAuthenticatedSession(makeSession(1, 10, plan));
          await seedContacts(wsA, [['111@c.us', 'Alice']]);
          await seedAction(wsA, 'flow-entry', {
            customMessage: 'Hello {name}',
            schedule: {
              enabled: true,
              intervalMinutes: 30,
              nextRunAt: new Date(Date.now() - 60_000).toISOString(),
            },
          });
          if (entry === 'todo') {
            await seedDueWorkflowTodo(wsA, 'todo-1', 'flow-entry');
          }

          const result = await startViaEntryPoint(entry, 'flow-entry');

          expect(result.code).toBe(0);
          expect(sentTo).toEqual(['111@c.us']);
          expect(authPrompts).toHaveLength(0);
          expect(upgradePrompts).toHaveLength(0);
          expect(verifyPrompts).toBe(0);
        }
      );
    }

    it('allows webhook Flows on Business while keeping Business-only webhook gate on Pro', async () => {
      await seedAction(wsA, 'flow-hook', { actionId: 'act-1' });

      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      const proResult = await workflowService.executeWorkflow('flow-hook', {
        chatId: '111@c.us',
        incomingMessage: null,
      });
      expect(proResult.code).toBe(-1);
      expect(integrationService.runAction).not.toHaveBeenCalled();
      expect(upgradePrompts).toHaveLength(0);

      authService._applyAuthenticatedSession(makeSession(1, 10, 'business'));
      const businessResult = await workflowService.executeWorkflow('flow-hook', {
        chatId: '111@c.us',
        incomingMessage: null,
      });
      expect(businessResult.code).toBe(0);
      expect(integrationService.runAction).toHaveBeenCalledTimes(1);
    });
  });

  describe('prompts, email verification, role separation, defaults and linked Flows', () => {
    it('shows at most one prompt per panel session and cause across repeated refusals', async () => {
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'flow-1', { customMessage: 'Hi {name}' });

      // Two signed-out runs -> one sign-in prompt.
      authService.logout();
      await workflowService.executeWorkflow('flow-1', { chatId: '111@c.us', incomingMessage: null });
      await workflowService.executeWorkflow('flow-1', { chatId: '111@c.us', incomingMessage: null });
      expect(authPrompts).toHaveLength(1);
      expect(upgradePrompts).toHaveLength(0);

      // Two Free-plan runs -> one upgrade prompt (different cause).
      authService._applyAuthenticatedSession(makeSession(1, 10, 'free'));
      await workflowService.executeWorkflow('flow-1', { chatId: '111@c.us', incomingMessage: null });
      await workflowService.executeWorkflow('flow-1', { chatId: '111@c.us', incomingMessage: null });
      expect(authPrompts).toHaveLength(1);
      expect(upgradePrompts).toHaveLength(1);

      // Two unverified-email runs -> one verify-email prompt (different cause).
      authService._applyAuthenticatedSession(makeSession(1, 10, 'unverified'));
      await workflowService.executeWorkflow('flow-1', { chatId: '111@c.us', incomingMessage: null });
      await workflowService.executeWorkflow('flow-1', { chatId: '111@c.us', incomingMessage: null });
      expect(verifyPrompts).toBe(1);
      expect(sentTo).toEqual([]);
    });

    it('allows a cause to prompt again after an allowed Flow run in between', async () => {
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'flow-reprompt', { customMessage: 'Hi {name}' });

      // First sign-out prompts once across repeated runs.
      authService.logout();
      await workflowService.executeWorkflow('flow-reprompt', { chatId: '111@c.us', incomingMessage: null });
      await workflowService.executeWorkflow('flow-reprompt', { chatId: '111@c.us', incomingMessage: null });
      expect(authPrompts).toHaveLength(1);

      // Signing in and completing an allowed run resets prompt deduplication.
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      const allowedRes = await workflowService.executeWorkflow('flow-reprompt', { chatId: '111@c.us', incomingMessage: null });
      expect(allowedRes.code).toBe(0);
      expect(sentTo).toEqual(['111@c.us']);

      // A second sign-out in the same panel prompts again.
      authService.logout();
      await workflowService.executeWorkflow('flow-reprompt', { chatId: '111@c.us', incomingMessage: null });
      expect(authPrompts).toHaveLength(2);

      // First plan end prompts once, then an allowed Pro run resets it for a later plan end.
      authService._applyAuthenticatedSession(makeSession(1, 10, 'free'));
      await workflowService.executeWorkflow('flow-reprompt', { chatId: '111@c.us', incomingMessage: null });
      await workflowService.executeWorkflow('flow-reprompt', { chatId: '111@c.us', incomingMessage: null });
      expect(upgradePrompts).toHaveLength(1);

      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      const allowedAgain = await workflowService.executeWorkflow('flow-reprompt', { chatId: '111@c.us', incomingMessage: null });
      expect(allowedAgain.code).toBe(0);

      authService._applyAuthenticatedSession(makeSession(1, 10, 'free'));
      await workflowService.executeWorkflow('flow-reprompt', { chatId: '111@c.us', incomingMessage: null });
      expect(upgradePrompts).toHaveLength(2);
    });

    it('refuses an unverified account email and opens the account email verification dialog', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'unverified'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'flow-unverified', { customMessage: 'Hello {name}' });

      const result = await workflowService.executeWorkflow('flow-unverified', {
        chatId: '111@c.us',
        incomingMessage: null,
      });

      expect(result.code).toBe(-1);
      expect(result.message).toBe(translations.en.accessVerify);
      expect(sentTo).toEqual([]);
      expect(await getDatabaseForUser(wsA).campaigns.toArray()).toHaveLength(0);
      expect(verifyPrompts).toBe(1);
      expect(upgradePrompts).toHaveLength(0);
      expect(authPrompts).toHaveLength(0);
    });

    it('keeps existing behaviour when the plan allows Flows but the role does not include the Flows page', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro', { roleWorkflow: false }));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'flow-role-missing', { customMessage: 'Hello {name}' });

      expect(authService.getState().lastPermissions?.pages.workflow).toBe(false);

      const result = await workflowService.executeWorkflow('flow-role-missing', {
        chatId: '111@c.us',
        incomingMessage: null,
      });

      expect(result.code).toBe(0);
      expect(sentTo).toEqual(['111@c.us']);
      expect(upgradePrompts).toHaveLength(0);
      expect(authPrompts).toHaveLength(0);
    });

    it('keeps built-in default actions working even when signed out or on Free', async () => {
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'builtin-action', { customMessage: 'Built-in {name}' }, { isDefault: true });

      authService.logout();
      const signedOutResult = await workflowService.executeWorkflow('builtin-action', {
        chatId: '111@c.us',
        incomingMessage: null,
      });
      expect(signedOutResult.code).toBe(0);
      expect(sentTo).toEqual(['111@c.us']);
      expect(authPrompts).toHaveLength(0);

      sentTo = [];
      authService._applyAuthenticatedSession(makeSession(1, 10, 'free'));
      const freeResult = await workflowService.executeWorkflow('builtin-action', {
        chatId: '111@c.us',
        incomingMessage: null,
      });
      expect(freeResult.code).toBe(0);
      expect(sentTo).toEqual(['111@c.us']);
      expect(upgradePrompts).toHaveLength(0);
    });

    it('does not re-check the Flow plan for linked Flows inside an already-started run', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'child-flow', { customMessage: 'From child {name}' });
      await seedAction(wsA, 'parent-flow', {
        workflowGraph: buildLinearGraph([
          { id: 'delay-1', type: WORKFLOW_NODE_TYPES.DELAY, data: { duration: 2, unit: 'seconds' } },
          { id: 'link-1', type: WORKFLOW_NODE_TYPES.WORKFLOW, data: { workflowId: 'child-flow' } },
        ]),
      });

      // Downgrade plan mid-run while keeping the same session.
      onFlowDelay = () => {
        cacheSubscriptionSnapshot(makeSubscription(10, 'free'));
      };

      const result = await workflowService.executeWorkflow('parent-flow', {
        chatId: '111@c.us',
        incomingMessage: null,
      });

      expect(result.code).toBe(0);
      expect(sentTo).toEqual(['111@c.us']);
      expect(upgradePrompts).toHaveLength(0);
    });
  });

  describe('offline lease and not-yet-loaded plan', () => {
    it('allows Flows offline when a valid offline entitlement lease includes Flows', async () => {
      const futureExp = Math.floor(Date.now() / 1000) + 3600;
      const leaseToken = createJwtWithExp(futureExp, {
        tenantId: 10,
        plan: 'pro',
        status: 'active',
        pages: { dashboard: true, contacts: true, workflow: true, settings: true },
        operations: { 'workflow:create': true },
      });
      authService._applyAuthenticatedSession(
        makeSession(1, 10, 'pro', {
          subscriptionOverrides: {
            entitlementToken: leaseToken,
            entitlementExpiresAt: futureExp,
          },
        })
      );
      authService.keepSessionOffline('1@c.us');

      const getSubSpy = vi.spyOn(billingService, 'getSubscription');
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'flow-offline', { customMessage: 'Offline {name}' });

      const result = await workflowService.executeWorkflow('flow-offline', {
        chatId: '111@c.us',
        incomingMessage: null,
      });

      expect(result.code).toBe(0);
      expect(sentTo).toEqual(['111@c.us']);
      expect(getSubSpy).not.toHaveBeenCalled();
      expect(upgradePrompts).toHaveLength(0);
    });

    it('waits for an unloaded plan: runs when Pro loads, refuses when Free loads, and defers without running or prompting on a network error', async () => {
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'flow-startup', { customMessage: 'Startup {name}' });

      // Case 1: plan not loaded yet -> server responds with Pro -> runs without prompting.
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro', { omitSubscription: true }));
      vi.spyOn(billingService, 'getSubscription').mockImplementationOnce(async () => {
        const snapshot = makeSubscription(10, 'pro');
        cacheSubscriptionSnapshot(snapshot);
        return snapshot;
      });
      const proRes = await workflowService.executeWorkflow('flow-startup', {
        chatId: '111@c.us',
        incomingMessage: null,
      });
      expect(proRes.code).toBe(0);
      expect(sentTo).toEqual(['111@c.us']);
      expect(upgradePrompts).toHaveLength(0);

      // Case 2: plan not loaded yet -> server responds with Free -> refuses and prompts upgrade.
      sentTo = [];
      authService._applyAuthenticatedSession(makeSession(1, 10, 'free', { omitSubscription: true }));
      vi.spyOn(billingService, 'getSubscription').mockImplementationOnce(async () => {
        const snapshot = makeSubscription(10, 'free');
        cacheSubscriptionSnapshot(snapshot);
        return snapshot;
      });
      const freeRes = await workflowService.executeWorkflow('flow-startup', {
        chatId: '111@c.us',
        incomingMessage: null,
      });
      expect(freeRes.code).toBe(-1);
      expect(sentTo).toEqual([]);
      expect(upgradePrompts).toHaveLength(1);

      // Case 3: plan not loaded yet -> network error -> returns separate plan-unknown result, sends nothing, no prompt.
      resetFlowAccessPrompts();
      upgradePrompts = [];
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro', { omitSubscription: true }));
      vi.spyOn(billingService, 'getSubscription').mockRejectedValueOnce(new Error('Network offline'));
      const campaignsBefore = await getDatabaseForUser(wsA).campaigns.count();
      const netErrRes = await workflowService.executeWorkflow('flow-startup', {
        chatId: '111@c.us',
        incomingMessage: null,
      });
      expect(netErrRes.code).toBe(WORKFLOW_PLAN_UNKNOWN_CODE);
      expect(isWorkflowPlanUnknownResult(netErrRes)).toBe(true);
      expect(netErrRes.data).toMatchObject({ code: WORKFLOW_PLAN_UNKNOWN, deferred: true });
      expect(netErrRes.message).toBe(translations.en.flowPlanCheckUnavailable);
      expect(sentTo).toEqual([]);
      expect(await getDatabaseForUser(wsA).campaigns.count()).toBe(campaignsBefore);
      expect(upgradePrompts).toHaveLength(0);
      expect(authPrompts).toHaveLength(0);
      expect(verifyPrompts).toBe(0);
    });

    it.each<Array<'manual' | 'autoReply' | 'schedule' | 'todo'>[number]>([
      'manual',
      'autoReply',
      'schedule',
      'todo',
    ])('unknown plan on %s start: sends nothing, shows no prompt, and runs once when plan becomes known', async (entry) => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro', { omitSubscription: true }));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      const pastDue = new Date(Date.now() - 60_000).toISOString();
      await seedAction(wsA, 'flow-unknown-entry', {
        customMessage: 'Hello {name}',
        schedule: {
          enabled: true,
          intervalMinutes: 60,
          nextRunAt: pastDue,
        },
      });
      if (entry === 'todo') {
        await seedDueWorkflowTodo(wsA, 'todo-unknown-1', 'flow-unknown-entry');
      }

      const getSubSpy = vi.spyOn(billingService, 'getSubscription').mockRejectedValueOnce(new Error('Network offline'));

      if (entry === 'manual') {
        const res = await workflowService.executeWorkflow('flow-unknown-entry', {
          chatId: '111@c.us',
          incomingMessage: { id: 'm1', body: 'hi', chatId: '111@c.us', type: 'chat', timestamp: Date.now() } as any,
        });
        expect(res.code).toBe(WORKFLOW_PLAN_UNKNOWN_CODE);
        expect(res.message).toBe(translations.en.flowPlanCheckUnavailable);
      } else if (entry === 'autoReply') {
        const res = await workflowService.executeWorkflow('flow-unknown-entry', {
          chatId: '111@c.us',
          incomingMessage: { id: 'm1', body: 'hi', chatId: '111@c.us', type: 'chat', timestamp: Date.now() } as any,
          contextMessages: [],
          aiAgent: 1,
        });
        expect(res.code).toBe(WORKFLOW_PLAN_UNKNOWN_CODE);
        expect(res.message).toBe(translations.en.flowPlanCheckUnavailable);
      } else if (entry === 'schedule') {
        await workflowSchedulerService.checkAndExecuteWorkflows();
        const stored = JSON.parse(String((await getDatabaseForUser(wsA).actions.get('flow-unknown-entry'))?.action));
        expect(stored.schedule.nextRunAt).toBe(pastDue);
        expect(stored.schedule.failureCount ?? 0).toBe(0);
        expect(stored.schedule.runCount ?? 0).toBe(0);
        expect(stored.schedule.lastError).toBeUndefined();
      } else {
        await todoSchedulerService.checkAndExecuteTodos();
        const storedTodo = await getDatabaseForUser(wsA).todos.get('todo-unknown-1');
        expect(storedTodo?.executed).toBe(false);
        expect(storedTodo?.completed).toBe(false);
        expect(storedTodo?.executionError).toBeUndefined();
      }

      expect(getSubSpy).toHaveBeenCalledTimes(1);
      expect(sentTo).toEqual([]);
      expect(integrationService.runAction).not.toHaveBeenCalled();
      expect(await getDatabaseForUser(wsA).campaigns.toArray()).toHaveLength(0);
      expect(authPrompts).toHaveLength(0);
      expect(upgradePrompts).toHaveLength(0);
      expect(verifyPrompts).toBe(0);

      // Plan becomes known as Pro: runs once and does not repeat on subsequent scheduler checks.
      cacheSubscriptionSnapshot(makeSubscription(10, 'pro'));

      if (entry === 'manual') {
        const res = await workflowService.executeWorkflow('flow-unknown-entry', {
          chatId: '111@c.us',
          incomingMessage: { id: 'm2', body: 'hi', chatId: '111@c.us', type: 'chat', timestamp: Date.now() } as any,
        });
        expect(res.code).toBe(0);
      } else if (entry === 'autoReply') {
        const res = await workflowService.executeWorkflow('flow-unknown-entry', {
          chatId: '111@c.us',
          incomingMessage: { id: 'm2', body: 'hi', chatId: '111@c.us', type: 'chat', timestamp: Date.now() } as any,
          contextMessages: [],
          aiAgent: 1,
        });
        expect(res.code).toBe(0);
      } else if (entry === 'schedule') {
        await workflowSchedulerService.checkAndExecuteWorkflows();
        await workflowSchedulerService.checkAndExecuteWorkflows();
        const stored = JSON.parse(String((await getDatabaseForUser(wsA).actions.get('flow-unknown-entry'))?.action));
        expect(stored.schedule.runCount).toBe(1);
        expect(stored.schedule.failureCount).toBe(0);
        expect(new Date(stored.schedule.nextRunAt).getTime()).toBeGreaterThan(Date.now());
      } else {
        await todoSchedulerService.checkAndExecuteTodos();
        await todoSchedulerService.checkAndExecuteTodos();
        const storedTodo = await getDatabaseForUser(wsA).todos.get('todo-unknown-1');
        expect(storedTodo?.executed).toBe(true);
        expect(storedTodo?.completed).toBe(true);
      }

      expect(sentTo).toEqual(['111@c.us']);
      expect(authPrompts).toHaveLength(0);
      expect(upgradePrompts).toHaveLength(0);
    });

    it.each([
      ['schedule', 'connection'], ['todo', 'connection'], ['message todo', 'connection'],
      ['schedule', 'answer'], ['todo', 'answer'], ['message todo', 'answer'],
      ['schedule', 'answer, a full workspace'], ['todo', 'answer, a full workspace'], ['message todo', 'answer, a full workspace'],
    ])('a due %s waits for the %s, and runs once afterwards', async (entry, missing) => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      const pastDue = new Date(Date.now() - 60_000).toISOString();
      await seedAction(wsA, 'flow-offline', {
        customMessage: 'Hello {name}',
        ...(entry === 'schedule' ? { schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue } } : {}),
      });
      const db = getDatabaseForUser(wsA);
      if (entry !== 'schedule') await seedDueWorkflowTodo(wsA, 'todo-offline', 'flow-offline');
      if (entry === 'message todo') await db.todos.update('todo-offline', { executionConfig: { type: 'message', customMessage: 'Hello' } as any });
      const check = () => entry === 'schedule' ? workflowSchedulerService.checkAndExecuteWorkflows() : todoSchedulerService.checkAndExecuteTodos();
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(missing !== 'connection');
      // Signed in with the dialog, which asks before the number is connected.
      if (missing.startsWith('answer')) authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'), false, false);

      await check();
      if (entry === 'schedule') {
        const { schedule } = JSON.parse(String((await db.actions.get('flow-offline'))?.action));
        expect(schedule.nextRunAt).toBe(pastDue);
        expect(schedule.runCount ?? 0).toBe(0);
      } else {
        const todo = await db.todos.get('todo-offline');
        expect(todo).toMatchObject({ executed: false, completed: false });
        expect(todo?.executionError).toBeUndefined();
      }
      expect(await db.campaigns.count()).toBe(0);
      expect(sentTo).toEqual([]);

      online.mockReturnValue(true);
      if (missing === 'answer') authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      // Without a free seat it goes on waiting.
      if (missing.endsWith('full workspace')) {
        vi.spyOn(apiClient, 'request').mockRejectedValueOnce(new APIError('full', 402, 'SEAT_LIMIT_REACHED', null, false));
        await expect(authService.bindWhatsApp({ id: '1@c.us' } as any)).rejects.toMatchObject({ status: 402 });
        await check();
        expect(sentTo).toEqual([]);
        authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      }
      await check();
      await check();
      expect(sentTo).toEqual(['111@c.us']);
    });

    it.each(['schedule', 'todo'])('a due %s that the plan refuses is not marked while the answer is open', async (entry) => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'free'), false, false);
      const pastDue = new Date(Date.now() - 60_000).toISOString();
      await seedAction(wsA, 'flow-refused', { customMessage: 'Hello', ...(entry === 'schedule' ? { schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue } } : {}) });
      const db = getDatabaseForUser(wsA);
      if (entry === 'todo') await seedDueWorkflowTodo(wsA, 'todo-refused', 'flow-refused');
      const marked = async () => entry === 'todo' ? Boolean((await db.todos.get('todo-refused'))?.executionError)
        : JSON.parse(String((await db.actions.get('flow-refused'))?.action)).schedule.nextRunAt !== pastDue;
      const check = () => entry === 'schedule' ? workflowSchedulerService.checkAndExecuteWorkflows() : todoSchedulerService.checkAndExecuteTodos();
      await check();
      expect(await marked()).toBe(false);
      authService._applyAuthenticatedSession(makeSession(1, 10, 'free'));
      await check();
      expect(await marked()).toBe(true);
    });

    it.each(['Flow', 'message todo'])('a running %s counts as being sent until it ends', async (entry) => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'flow-busy', { customMessage: 'Hello' });
      const during: boolean[] = [];
      vi.mocked(whatsappService.request).mockImplementation(async () => { during.push(isDispatching()); return { messageSendResult: 'OK' } as any; });
      if (entry === 'Flow') {
        // From the first step on, also when it is not a message.
        const { executeWorkflowWithSession: steps } = workflowService as any;
        vi.spyOn(workflowService as any, 'executeWorkflowWithSession').mockImplementation(function (this: unknown, ...args) {
          during.push(isDispatching());
          return steps.apply(this, args);
        });
        await workflowService.executeWorkflow('flow-busy', { chatId: '111@c.us' } as any);
      } else {
        await seedDueWorkflowTodo(wsA, 'todo-busy', 'flow-busy');
        await getDatabaseForUser(wsA).todos.update('todo-busy', { executionConfig: { type: 'message', customMessage: 'Hello' } as any });
        await todoSchedulerService.checkAndExecuteTodos();
      }
      expect(during.length).toBeGreaterThan(0);
      expect(during).not.toContain(false);
      expect(isDispatching()).toBe(false);
    });

    it('all due Flows wait when the question comes while the first one runs', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      const pastDue = new Date(Date.now() - 60_000).toISOString();
      // Shared Flows, because these do not wait for the plan.
      for (const id of ['flow-a', 'flow-b']) await seedAction(wsA, id, { customMessage: 'Hello', schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue } }, { isDefault: true });
      const run = vi.spyOn(workflowService, 'executeWorkflow').mockImplementation(async () => {
        authService.keepSessionOffline('1@c.us');
        return { code: 0, message: '' } as any;
      });
      await workflowSchedulerService.checkAndExecuteWorkflows();
      await workflowSchedulerService.checkAndExecuteWorkflows();
      expect(run).toHaveBeenCalledOnce();
      const second = run.mock.calls[0][0] === 'flow-a' ? 'flow-b' : 'flow-a';
      const { schedule } = JSON.parse(String((await getDatabaseForUser(wsA).actions.get(second))?.action));
      expect(schedule.nextRunAt).toBe(pastDue);
    });

    it('a Flow that is started without a connection fails before it creates a campaign', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'flow-offline', { customMessage: 'Hello {name}' });
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const result = await workflowService.executeWorkflow('flow-offline', { chatId: '111@c.us', incomingMessage: null });
      expect(result).toMatchObject({ code: -1, message: translations.en.flowOffline });
      expect(await getDatabaseForUser(wsA).campaigns.count()).toBe(0);
      expect(sentTo).toEqual([]);
    });

    it.each(['schedule', 'todo', 'auto reply'])('a Flow that %s has started keeps its message when the connection is lost', async (entry) => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'flow-lost', {
        customMessage: 'Hello {name}',
        ...(entry === 'schedule' ? { schedule: { enabled: true, intervalMinutes: 60, nextRunAt: new Date(Date.now() - 60_000).toISOString() } } : {}),
      });
      const db = getDatabaseForUser(wsA);
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
      const run = workflowService.executeWorkflow.bind(workflowService);
      vi.spyOn(workflowService, 'executeWorkflow').mockImplementation(async (...args) => {
        online.mockReturnValue(false);
        return run(...args);
      });
      if (entry === 'schedule') {
        await workflowSchedulerService.checkAndExecuteWorkflows();
      } else if (entry === 'todo') {
        await seedDueWorkflowTodo(wsA, 'todo-lost', 'flow-lost');
        await todoSchedulerService.checkAndExecuteTodos();
      } else {
        await workflowService.executeWorkflow('flow-lost', { chatId: '111@c.us', incomingMessage: null, automatic: true });
      }
      expect(await db.campaigns.toArray()).toMatchObject([{ status: 'paused', failureReason: 'DEVICE_OFFLINE', failedCount: 0 }]);
      expect(sentTo).toEqual([]);
      const waits = translations.en.flowMessagePaused;
      if (entry === 'schedule') expect(JSON.parse(String((await db.actions.get('flow-lost'))?.action)).schedule).toMatchObject({ lastError: waits });
      if (entry === 'todo') expect(await db.todos.get('todo-lost')).toMatchObject({ completed: false, executionError: waits });
    });

    describe('a Flow with two messages', () => {
      const run = async (automatic = true) => {
        authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
        await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Ben']]);
        await seedAction(wsA, 'flow-two', { workflowGraph: buildLinearGraph([
          { id: 'm1', type: WORKFLOW_NODE_TYPES.MESSAGE, data: { customMessage: 'One' } },
          { id: 'd', type: WORKFLOW_NODE_TYPES.DELAY, data: { duration: 2, unit: 'seconds' } },
          { id: 'm2', type: WORKFLOW_NODE_TYPES.MESSAGE, data: { customMessage: 'Two' } },
        ]) });
        return workflowService.executeWorkflow('flow-two', { chatId: '111@c.us', incomingMessage: null, automatic });
      };
      const campaigns = async () => (await getDatabaseForUser(wsA).campaigns.toArray()).map(({ messageContent, status, failedCount }) => [messageContent, status, failedCount]).sort();
      /** What WhatsApp makes of each message. */
      const answer = (send: () => unknown) => vi.mocked(whatsappService.request).mockImplementation(async (type: string) => type === 'SEND_MESSAGE' ? send() as any : { success: true });

      it('ends when the first one waits, also if the connection is back for the second one', async () => {
        const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
        onFlowDelay = async () => { online.mockReturnValue(true); };
        expect(await run()).toMatchObject({ code: -1, message: translations.en.flowMessagePaused });
        expect(await campaigns()).toEqual([['One', 'paused', 0]]);
        expect(sentTo).toEqual([]);
      });

      it('says so when the second one waits', async () => {
        const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
        onFlowDelay = async () => { online.mockReturnValue(false); };
        expect(await run(false)).toMatchObject({ code: -1, message: translations.en.flowMessagePaused });
        expect(await campaigns()).toEqual([['One', 'completed', 0], ['Two', 'paused', 0]]);
      });

      it.each([
        ['has failed', () => ({ outcome: 'failed', messageSendResult: 'Invalid recipient' })],
        ['has no answer', () => { throw new Error('Request timeout'); }],
      ])('goes on when a single recipient %s', async (_, fail) => {
        let asked = 0;
        answer(() => (asked += 1) === 1 ? fail() : { messageSendResult: 'OK', id: `m${asked}` });
        expect(await run()).toMatchObject({ code: 0 });
        expect(await campaigns()).toEqual([['One', 'completed', 1], ['Two', 'completed', 0]]);
      });

      it('ends when nobody got the first one', async () => {
        answer(() => ({ outcome: 'failed', messageSendResult: 'Invalid recipient' }));
        expect(await run()).toMatchObject({ code: -1, message: translations.en.flowNobodyReached });
        expect(await campaigns()).toEqual([['One', 'completed', 2]]);
      });

      it('ends when the first one is cancelled', async () => {
        const db = getDatabaseForUser(wsA);
        answer(async () => {
          await db.campaigns.toCollection().modify({ status: 'cancelled' });
          return { messageSendResult: 'OK', id: 'm' };
        });
        expect(await run()).toMatchObject({ code: -1, message: translations.en.flowMessageNotSent });
        expect((await campaigns()).map(([, status]) => status)).toEqual(['cancelled']);
      });
    });

    it.each(['the same Flow', 'a linked Flow'])('a message of a later step in %s is kept when the connection is lost', async (place) => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      const message = { id: 'm', type: WORKFLOW_NODE_TYPES.MESSAGE, data: { customMessage: 'Hello {name}' } };
      await seedAction(wsA, 'flow-linked', { workflowGraph: buildLinearGraph([message]) });
      await seedAction(wsA, 'flow-steps', { workflowGraph: buildLinearGraph([
        { id: 'c', type: WORKFLOW_NODE_TYPES.CONFIRM, data: { title: 'Go on' } },
        place === 'the same Flow' ? message : { id: 'w', type: WORKFLOW_NODE_TYPES.WORKFLOW, data: { workflowId: 'flow-linked' } },
      ]) });
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      await workflowService.executeWorkflow('flow-steps', { chatId: '111@c.us', incomingMessage: null, autoConfirm: true });
      expect(await getDatabaseForUser(wsA).campaigns.toArray()).toMatchObject([{ status: 'paused', failureReason: 'DEVICE_OFFLINE' }]);

      // As the first step it only fails: the user can start the Flow again.
      const first = await workflowService.executeWorkflow('flow-linked', { chatId: '111@c.us', incomingMessage: null });
      expect(first).toMatchObject({ code: -1, message: translations.en.flowOffline });
      expect(await getDatabaseForUser(wsA).campaigns.count()).toBe(1);
    });

    it.each([
      ['nobody matches', 'nobody', null, false],
      ['nobody got it', 'failed', translations.en.flowNobodyReached, false],
      ['the only one gave no answer', 'no answer', translations.en.flowNobodyReached, true],
      ['it is paused before a message', 'offline', translations.en.flowMessagePaused, false],
      ['it is paused after a message', 'offline later', translations.en.flowMessagePaused, true],
      ['it has no message', 'webhook', null, true],
      ['nobody matches the last step', 'last', null, true],
      ['nobody matches the first of two steps', 'first', `${translations.en.flowNoRecipients} ${translations.en.flowStepsNotRun}`, false],
      ['nobody matches a linked Flow before another step', 'linked', `${translations.en.flowNoRecipients} ${translations.en.flowStepsNotRun}`, false],
      ['an integration fails after a message', 'then webhook', expect.any(String), true],
      ['an integration fails', 'webhook fails', expect.any(String), true],
      ['an integration was not called', 'webhook gone', expect.any(String), false],
      ['nobody got it after a delay', 'delay failed', translations.en.flowNobodyReached, false],
    ])('a late run when %s', async (_, kind, lastError, counts) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date(2030, 0, 8, 8, 0));
        authService._applyAuthenticatedSession(makeSession(1, 10, 'business'));
        await seedContacts(wsA, [['111@c.us', 'Alice']]);
        if (kind === 'failed') vi.mocked(whatsappService.request).mockResolvedValue({ outcome: 'failed', messageSendResult: 'Invalid recipient' } as any);
        if (kind === 'no answer') vi.mocked(whatsappService.request).mockRejectedValue(new Error('Request timeout'));
        if (kind.startsWith('offline')) {
          await seedContacts(wsA, [['222@c.us', 'Ben']]);
          const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
          const start = workflowService.executeWorkflow.bind(workflowService);
          vi.spyOn(workflowService, 'executeWorkflow').mockImplementation(async (...args) => {
            if (kind === 'offline') online.mockReturnValue(false);
            else onMessageDelay = async () => { online.mockReturnValue(false); };
            return start(...args);
          });
        }
        const nobody = { customMessage: 'Hello', contactFilters: { selectedTags: ['none'] } };
        const webhook = { actionId: 'act-1' };
        if (kind === 'delay failed') vi.mocked(whatsappService.request).mockResolvedValue({ outcome: 'failed', messageSendResult: 'Invalid recipient' } as any);
        if (kind === 'webhook gone') vi.mocked(integrationService.getAction).mockRejectedValue(new Error('Gone'));
        if (['then webhook', 'webhook fails'].includes(kind)) vi.mocked(integrationService.runAction).mockRejectedValue(new Error('Offline system'));
        const message = (id: string, data = {}) => ({ id, type: WORKFLOW_NODE_TYPES.MESSAGE, data: { customMessage: 'Hello', ...data } });
        const action = { id: 'w', type: WORKFLOW_NODE_TYPES.WEBHOOK, data: webhook };
        const steps: Record<string, any[]> = {
          last: [message('m1'), message('m2', nobody)],
          first: [message('m1', nobody), message('m2')],
          linked: [{ id: 'l', type: WORKFLOW_NODE_TYPES.WORKFLOW, data: { workflowId: 'flow-nobody' } }, message('m2')],
          'then webhook': [message('m1'), action],
          'webhook fails': [action],
          'webhook gone': [action],
          'delay failed': [{ id: 'd', type: WORKFLOW_NODE_TYPES.DELAY, data: { duration: 2, unit: 'seconds' } }, message('m1')],
        };
        await seedAction(wsA, 'flow-nobody', { workflowGraph: buildLinearGraph([message('m', nobody)]) });
        await seedAction(wsA, 'flow-late', {
          ...(kind === 'nobody' ? nobody : ['failed', 'no answer', 'offline', 'offline later'].includes(kind) ? { customMessage: 'Hello' } : kind === 'webhook' ? webhook : { workflowGraph: buildLinearGraph(steps[kind]) }),
          schedule: { enabled: true, intervalDays: 1, startTime: '09:00', nextRunAt: new Date(2030, 0, 7, 9, 0).toISOString() },
        });
        await workflowSchedulerService.checkAndExecuteWorkflows();
        const { schedule } = JSON.parse(String((await getDatabaseForUser(wsA).actions.get('flow-late'))?.action));
        expect(schedule).toMatchObject({ runCount: 1, lastError });
        expect('lateRunAt' in schedule).toBe(counts);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      ['file', 'rejected'], ['file', 'ERROR_UNKNOWN'], ['text', 'ERROR_UNKNOWN'],
      ['list', 'rejected'], ['event', 'rejected'],
      ['text', 'Failed to find or create chat for 111@c.us'],
      ['text', 'Chat not found in ChatStore for 111@c.us'],
      ['text', 'The account LID is unavailable'],
      ['text', 'native LID error'], ['file', 'media preparation error'],
    ])('a late Flow with one %s send decides whether to skip the nearby run (%s)', async (kind, outcome) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const notQueued = outcome !== 'rejected' && outcome !== 'ERROR_UNKNOWN';
      const send = vi.fn(async () => {
        if (outcome === 'native LID error' || outcome === 'media preparation error') {
          const packaged = packagedChat();
          if (kind === 'text') {
            packaged.state.lidError = new Error(outcome);
            return packaged.send();
          }
          packaged.state.prepError = new Error(outcome);
          return packaged.sendFile();
        }
        if (notQueued) throw Object.assign(new Error(outcome), { code: 'send_lookup_failed' });
        if (outcome === 'rejected') return { id: 'queued', sendMsgResult: Promise.reject(new Error('Lost ack')) };
        return { id: 'queued', sendMsgResult: { messageSendResult: outcome } };
      });
      vi.stubGlobal('WPP', { chat: { sendFileMessage: send, sendTextMessage: send, sendListMessage: send, sendEventMessage: send } });
      try {
        vi.setSystemTime(new Date(2030, 0, 8, 8, 0));
        authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
        await seedContacts(wsA, [['111@c.us', 'Alice']]);
        const messages: Record<string, string> = {
          text: 'Hello',
          file: JSON.stringify({ messageType: 'media', mediaFiles: [{ name: 'photo.png', type: 'image/png', data: 'data:image/png;base64,AA==' }] }),
          list: JSON.stringify({ messageType: 'list', buttonText: 'Open', description: 'D', sections: [{ rows: [{ title: 'R' }] }] }),
          event: JSON.stringify({ messageType: 'event', name: 'N', description: 'D', startTime: '2030-01-09T10:00' }),
        };
        await seedAction(wsA, 'daily-send', {
          customMessage: messages[kind],
          schedule: { enabled: true, intervalDays: 1, startTime: '09:00', nextRunAt: new Date(2030, 0, 7, 9, 0).toISOString() },
        });
        const service = WAProService.getInstance();
        vi.mocked(whatsappService.request).mockImplementation(async (type, payload) => {
          if (type === 'SEND_MESSAGE') return service.sendMessage(payload.contactId, payload.message);
          if (type === 'SEND_FILE_MESSAGE') return service.sendFileMessage(payload.contactId, payload.file, payload.caption);
          if (type === 'SEND_LIST_MESSAGE') return service.sendListMessage(payload.contactId, payload.listConfig);
          if (type === 'SEND_EVENT_MESSAGE') return service.sendEventMessage(payload.contactId, payload.options);
          return { success: true };
        });
        await workflowSchedulerService.checkAndExecuteWorkflows();
        expect(send).toHaveBeenCalledTimes(1);
        const nearby = new Date(2030, 0, 8, 9, 0);
        vi.setSystemTime(nearby);
        workflowSchedulerService.clearCache();
        await workflowSchedulerService.checkAndExecuteWorkflows();
        expect(send).toHaveBeenCalledTimes(notQueued ? 2 : 1);
        const action = await getDatabaseForUser(wsA).actions.get('daily-send');
        const { schedule } = JSON.parse(String(action?.action));
        expect(schedule.runCount).toBe(notQueued ? 2 : 1);
        expect(schedule.skippedRunAt).toBe(notQueued ? undefined : nearby.toISOString());
      } finally {
        vi.unstubAllGlobals();
        vi.useRealTimers();
      }
    });

    it('a daily Flow that ran late skips its regular run right after it, and other devices hear of it', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date(2030, 0, 8, 8, 0));
        authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
        await seedContacts(wsA, [['111@c.us', 'Alice']]);
        const schedule = { enabled: true, intervalDays: 1, startTime: '09:00', nextRunAt: new Date(2030, 0, 7, 9, 0).toISOString() };
        await seedAction(wsA, 'flow-daily', { customMessage: 'Hello {name}', schedule });
        const check = async (day: number, hour: number) => {
          vi.setSystemTime(new Date(2030, 0, day, hour, 0));
          workflowSchedulerService.clearCache();
          await workflowSchedulerService.checkAndExecuteWorkflows();
        };
        await check(8, 8);
        expect(sentTo).toHaveLength(1);
        const upload = vi.spyOn(workflowSchedulerService, 'syncActionIfUnchanged');
        await check(8, 9);
        expect(sentTo).toHaveLength(1);
        expect(await upload.mock.results[0].value).toBe(true);
        expect(upload.mock.calls[0][2]).toContain('skippedRunAt');
        await check(9, 9);
        expect(sentTo).toHaveLength(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not complete or repeat a to-do when the send result is unclear', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      const db = getDatabaseForUser(wsA);
      await db.todos.put({
        id: 'unclear', title: 'Reminder', contactIds: ['111@c.us'], dueDate: new Date(Date.now() - 60_000),
        autoExecute: true, executed: false, completed: false,
        executionConfig: { type: 'message', customMessage: 'Hello' },
      });
      const request = vi.mocked(whatsappService.request).mockResolvedValue({ messageSendResult: 'Message send no result' });
      await todoSchedulerService.checkAndExecuteTodos();
      await todoSchedulerService.checkAndExecuteTodos();
      expect(await db.todos.get('unclear')).toMatchObject({ executed: true, completed: false, executionError: expect.any(String) });
      expect(request.mock.calls.filter(([type]) => type === 'SEND_MESSAGE')).toHaveLength(1);
    });

    it('a due to-do that the plan refuses is ended also without a connection', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'free'));
      await seedAction(wsA, 'flow-offline', { customMessage: 'Hello' });
      await seedDueWorkflowTodo(wsA, 'todo-refused', 'flow-offline');
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      await todoSchedulerService.checkAndExecuteTodos();
      expect(await getDatabaseForUser(wsA).todos.get('todo-refused')).toMatchObject({ executed: true, completed: false, executionError: expect.any(String) });
    });

    it('a due Flow that the plan refuses is skipped also without a connection', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'free'));
      const pastDue = new Date(Date.now() - 60_000).toISOString();
      await seedAction(wsA, 'flow-offline', { customMessage: 'Hello', schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue } });
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      await workflowSchedulerService.checkAndExecuteWorkflows();
      const { schedule } = JSON.parse(String((await getDatabaseForUser(wsA).actions.get('flow-offline'))?.action));
      expect(new Date(schedule.nextRunAt).getTime()).toBeGreaterThan(Date.now());
    });

    it('does not run or prompt when an ended trial date or expired lease cannot be refreshed', async () => {
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'flow-expired-trial', { customMessage: 'Expired trial {name}' });

      // Ended trial date with failing plan refresh.
      authService._applyAuthenticatedSession(
        makeSession(1, 10, 'trial', {
          subscriptionOverrides: {
            trialEndsAt: new Date(Date.now() - 60_000).toISOString(),
          },
        })
      );
      const getSubSpy = vi.spyOn(billingService, 'getSubscription').mockRejectedValue(new Error('Network offline'));

      const trialRes = await workflowService.executeWorkflow('flow-expired-trial', {
        chatId: '111@c.us',
        incomingMessage: null,
      });
      expect(trialRes.code).toBe(WORKFLOW_PLAN_UNKNOWN_CODE);
      expect(trialRes.message).toBe(translations.en.flowPlanCheckUnavailable);
      expect(getSubSpy).toHaveBeenCalledTimes(1);
      expect(sentTo).toEqual([]);
      expect(upgradePrompts).toHaveLength(0);
      expect(authPrompts).toHaveLength(0);

      // Expired offline lease with failing plan refresh.
      const pastExp = Math.floor(Date.now() / 1000) - 60;
      const expiredLease = createJwtWithExp(pastExp, {
        tenantId: 10,
        plan: 'pro',
        status: 'active',
        pages: { dashboard: true, contacts: true, workflow: true, settings: true },
        operations: { 'workflow:create': true },
      });
      authService._applyAuthenticatedSession(
        makeSession(1, 10, 'pro', {
          subscriptionOverrides: {
            entitlementToken: expiredLease,
            entitlementExpiresAt: pastExp,
          },
        })
      );
      authService.keepSessionOffline('1@c.us');

      const leaseRes = await workflowService.executeWorkflow('flow-expired-trial', {
        chatId: '111@c.us',
        incomingMessage: null,
      });
      expect(leaseRes.code).toBe(WORKFLOW_PLAN_UNKNOWN_CODE);
      expect(leaseRes.message).toBe(translations.en.flowPlanCheckUnavailable);
      expect(getSubSpy).toHaveBeenCalledTimes(2);
      expect(sentTo).toEqual([]);
      expect(upgradePrompts).toHaveLength(0);
      expect(authPrompts).toHaveLength(0);
    });

    it('makes only one plan request per check across several due Flows with an unknown plan', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro', { omitSubscription: true }));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      const pastDue = new Date(Date.now() - 60_000).toISOString();

      await seedAction(wsA, 'sched-u1', {
        customMessage: 'U1 {name}',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
      });
      await seedAction(wsA, 'sched-u2', {
        customMessage: 'U2 {name}',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
      });
      await seedAction(wsA, 'sched-u3', {
        customMessage: 'U3 {name}',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
      });

      const getSubSpy = vi.spyOn(billingService, 'getSubscription').mockRejectedValue(new Error('Network offline'));

      await workflowSchedulerService.checkAndExecuteWorkflows();

      expect(getSubSpy).toHaveBeenCalledTimes(1);
      expect(sentTo).toEqual([]);
      expect(upgradePrompts).toHaveLength(0);
      expect(authPrompts).toHaveLength(0);

      for (const id of ['sched-u1', 'sched-u2', 'sched-u3']) {
        const stored = JSON.parse(String((await getDatabaseForUser(wsA).actions.get(id))?.action));
        expect(stored.schedule.nextRunAt).toBe(pastDue);
        expect(stored.schedule.failureCount ?? 0).toBe(0);
        expect(stored.schedule.runCount ?? 0).toBe(0);
      }

      // Same single-request guarantee for multiple due workflow to-dos in one check.
      await seedDueWorkflowTodo(wsA, 'todo-u1', 'sched-u1');
      await seedDueWorkflowTodo(wsA, 'todo-u2', 'sched-u2');
      getSubSpy.mockClear();

      await todoSchedulerService.checkAndExecuteTodos();

      expect(getSubSpy).toHaveBeenCalledTimes(1);
      expect(sentTo).toEqual([]);
      expect((await getDatabaseForUser(wsA).todos.get('todo-u1'))?.executed).toBe(false);
      expect((await getDatabaseForUser(wsA).todos.get('todo-u2'))?.executed).toBe(false);
    });
  });

  describe('scheduler skip, no late send, and session-change isolation', () => {
    it('skips a refused scheduled Flow and advances nextRunAt so nothing is sent late after sign-in or upgrade', async () => {
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      const pastDue = new Date(Date.now() - 5 * 60_000).toISOString();
      await seedAction(wsA, 'sched-skip', {
        customMessage: 'Scheduled {name}',
        schedule: {
          enabled: true,
          intervalMinutes: 60,
          nextRunAt: pastDue,
        },
      });

      // Signed out when due: refused, schedule stays saved, nextRunAt advances to the future.
      authService.logout();
      await workflowSchedulerService.checkAndExecuteWorkflows();

      expect(sentTo).toEqual([]);
      expect(authPrompts).toHaveLength(1);
      const afterRefusal = JSON.parse(String((await getDatabaseForUser(wsA).actions.get('sched-skip'))?.action));
      expect(afterRefusal.schedule.enabled).toBe(true);
      expect(new Date(afterRefusal.schedule.nextRunAt).getTime()).toBeGreaterThan(Date.now());

      // User signs in with Pro: next check must NOT send the skipped run late.
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await workflowSchedulerService.checkAndExecuteWorkflows();
      expect(sentTo).toEqual([]);
    });

    it('still skips a scheduled Flow when an unknown plan later resolves to Free, and never sends it late after upgrade', async () => {
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      const pastDue = new Date(Date.now() - 5 * 60_000).toISOString();
      await seedAction(wsA, 'sched-unknown-then-free', {
        customMessage: 'Scheduled {name}',
        schedule: {
          enabled: true,
          intervalMinutes: 60,
          nextRunAt: pastDue,
        },
      });

      // Check 1: plan unknown and request fails -> keeps due time, sends nothing, no prompt.
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro', { omitSubscription: true }));
      vi.spyOn(billingService, 'getSubscription').mockRejectedValueOnce(new Error('Network offline'));
      await workflowSchedulerService.checkAndExecuteWorkflows();
      expect(sentTo).toEqual([]);
      expect(upgradePrompts).toHaveLength(0);
      const afterUnknown = JSON.parse(String((await getDatabaseForUser(wsA).actions.get('sched-unknown-then-free'))?.action));
      expect(afterUnknown.schedule.nextRunAt).toBe(pastDue);

      // Check 2: plan loads as Free -> refused, prompted once, nextRunAt advances to future.
      cacheSubscriptionSnapshot(makeSubscription(10, 'free'));
      await workflowSchedulerService.checkAndExecuteWorkflows();
      expect(sentTo).toEqual([]);
      expect(upgradePrompts).toHaveLength(1);
      const afterRefusal = JSON.parse(String((await getDatabaseForUser(wsA).actions.get('sched-unknown-then-free'))?.action));
      expect(afterRefusal.schedule.enabled).toBe(true);
      expect(afterRefusal.schedule.failureCount).toBe(1);
      expect(new Date(afterRefusal.schedule.nextRunAt).getTime()).toBeGreaterThan(Date.now());

      // Check 3: user upgrades to Pro -> skipped run is NOT sent late.
      cacheSubscriptionSnapshot(makeSubscription(10, 'pro'));
      await workflowSchedulerService.checkAndExecuteWorkflows();
      expect(sentTo).toEqual([]);
    });

    it('stops remaining due Flows after mid-run sign-out and advances the stopped Flow so returning does not re-send from the start', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
      const pastDue = new Date(Date.now() - 60_000).toISOString();

      await seedAction(wsA, 'sched-1', {
        customMessage: 'First {name}',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
      });
      await seedAction(wsA, 'sched-2', {
        customMessage: 'Second {name}',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
      });

      onMessageDelay = () => {
        authService.logout();
      };

      await workflowSchedulerService.checkAndExecuteWorkflows();

      // Only Alice from sched-1 received a message; Bob and sched-2 never started.
      expect(sentTo).toEqual(['111@c.us']);

      // sched-1's nextRunAt moved to the future so returning will not re-run it from the beginning.
      const sched1After = JSON.parse(String((await getDatabaseForUser(wsA).actions.get('sched-1'))?.action));
      expect(new Date(sched1After.schedule.nextRunAt).getTime()).toBeGreaterThan(Date.now());
      expect(sched1After.schedule.failureCount).toBe(1);

      // Sign back in and check again: sched-1 does NOT re-send to Alice.
      sentTo = [];
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await getDatabaseForUser(wsA).actions.update('sched-2', {
        action: JSON.stringify({
          customMessage: 'Second {name}',
          schedule: { enabled: false, intervalMinutes: 60, nextRunAt: null },
        }),
      });
      await workflowSchedulerService.checkAndExecuteWorkflows();
      expect(sentTo).toEqual([]);
    });

    it('writes nothing to the new workspace and starts no remaining due Flows after a workspace switch', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
      await seedContacts(wsB, [['333@c.us', 'Carol']]);
      const pastDue = new Date(Date.now() - 60_000).toISOString();

      await seedAction(wsA, 'sched-a1', {
        customMessage: 'WS A1 {name}',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
      });
      await seedAction(wsA, 'sched-a2', {
        customMessage: 'WS A2 {name}',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
      });
      // Seed a same-ID flow in Workspace B with a distinct sentinel schedule to verify zero cross-workspace writes.
      const wsBNextRun = new Date('2027-01-01T00:00:00Z').toISOString();
      await seedAction(wsB, 'sched-a1', {
        customMessage: 'WS B1 {name}',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: wsBNextRun, runCount: 0, failureCount: 0 },
      });

      onMessageDelay = () => {
        authService._applyAuthenticatedSession(makeSession(2, 20, 'pro'));
        switchUserDatabase(wsB);
        invalidateContactCache();
      };

      await workflowSchedulerService.checkAndExecuteWorkflows();

      // Only Alice in WS A got a message; sched-a2 did not run; Carol in WS B got nothing.
      expect(sentTo).toEqual(['111@c.us']);

      // WS A's sched-a1 advanced to the future.
      const wsA1 = JSON.parse(String((await getDatabaseForUser(wsA).actions.get('sched-a1'))?.action));
      expect(new Date(wsA1.schedule.nextRunAt).getTime()).toBeGreaterThan(Date.now());
      expect(wsA1.schedule.runCount).toBe(1);

      // WS B's same-ID action and campaigns are completely untouched.
      const wsB1 = JSON.parse(String((await getDatabaseForUser(wsB).actions.get('sched-a1'))?.action));
      expect(wsB1.schedule.nextRunAt).toBe(wsBNextRun);
      expect(wsB1.schedule.runCount).toBe(0);
      expect(wsB1.schedule.failureCount).toBe(0);
      expect(await getDatabaseForUser(wsB).campaigns.toArray()).toHaveLength(0);
    });
  });

  describe('to-do scheduler non-zero handling and loop prevention', () => {
    it('does not mark a refused to-do completed and does not retry it in a loop with repeated prompts', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'free'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'todo-flow', { customMessage: 'From todo {name}' });
      await seedDueWorkflowTodo(wsA, 'todo-refused', 'todo-flow');

      await todoSchedulerService.checkAndExecuteTodos();

      const afterFirst = await getDatabaseForUser(wsA).todos.get('todo-refused');
      expect(afterFirst?.completed).toBe(false);
      expect(afterFirst?.executed).toBe(true);
      expect(afterFirst?.executionError).toBe(translations.en.flowPlanUpgradeRequired);
      expect(sentTo).toEqual([]);
      expect(upgradePrompts).toHaveLength(1);

      // A second check must not re-run the refused to-do or emit another prompt.
      const execSpy = vi.spyOn(workflowService, 'executeWorkflow');
      await todoSchedulerService.checkAndExecuteTodos();
      expect(execSpy).not.toHaveBeenCalled();
      expect(upgradePrompts).toHaveLength(1);
    });

    it('does not mark a session-stopped to-do completed and writes nothing to the new workspace', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
      await seedContacts(wsB, [['333@c.us', 'Carol']]);
      await seedAction(wsA, 'todo-flow-stop', { customMessage: 'Todo {name}' });
      await seedDueWorkflowTodo(wsA, 'todo-stop-1', 'todo-flow-stop');
      await seedDueWorkflowTodo(wsA, 'todo-stop-2', 'todo-flow-stop');
      await getDatabaseForUser(wsB).todos.put({
        id: 'todo-stop-1',
        title: 'WS B Todo',
        completed: false,
        contactIds: ['333@c.us'],
        autoExecute: false,
        executed: false,
      });

      onMessageDelay = () => {
        authService._applyAuthenticatedSession(makeSession(2, 20, 'pro'));
        switchUserDatabase(wsB);
        invalidateContactCache();
      };

      await todoSchedulerService.checkAndExecuteTodos();

      expect(sentTo).toEqual(['111@c.us']);

      // Both to-dos are due and either may run first: one is stopped, the other never starts.
      const wsATodos = await getDatabaseForUser(wsA).todos.bulkGet(['todo-stop-1', 'todo-stop-2']);
      const started = wsATodos.filter((todo) => todo?.executed);
      const notStarted = wsATodos.filter((todo) => todo?.executed === false);
      expect(started).toHaveLength(1);
      expect(started[0]?.completed).toBe(false);
      expect(started[0]?.executionError).toBeTruthy();
      expect(notStarted).toHaveLength(1);
      expect(notStarted[0]?.completed).toBe(false);

      const wsBTodo1 = await getDatabaseForUser(wsB).todos.get('todo-stop-1');
      expect(wsBTodo1?.executed).toBe(false);
      expect(wsBTodo1?.completed).toBe(false);
      expect(wsBTodo1?.executionError).toBeUndefined();
    });
  });

  describe('i18n notices across en, zh, es, pt', () => {
    it('sends a seat over the plan to the owner instead of a plan', () => {
      const session = makeSession(1, 10, 'free');
      session.subscription.seatOverLimit = true;
      authService._applyAuthenticatedSession(session);
      expect(getFlowPlanDecision()).toEqual({ status: 'denied', reason: 'upgrade' });
      expect(flowPlanDeniedMessage('upgrade')).toBe(translations.en.accessSeatOverLimit);
    });

    it('provides WAPro-branded copy in all four locales with no legacy branding or raw codes', () => {
      for (const locale of ['en', 'zh', 'es', 'pt'] as const) {
        const map = translations[locale] as Record<string, string>;
        for (const key of ['authRequiredFlows', 'flowPlanUpgradeRequired']) {
          const text = map[key];
          expect(typeof text).toBe('string');
          expect(text.trim().length).toBeGreaterThan(0);
          expect(text).toContain('WAPro');
          expect(text).not.toMatch(/WA\s*Plus|WA\+|UPGRADE_REQUIRED|SIGN_IN_REQUIRED|WORKFLOW_PLAN_UNKNOWN|workflow:/i);
        }
        const unknownText = map.flowPlanCheckUnavailable;
        expect(typeof unknownText).toBe('string');
        expect(unknownText.trim().length).toBeGreaterThan(0);
        expect(unknownText).not.toMatch(/WA\s*Plus|WA\+|UPGRADE_REQUIRED|SIGN_IN_REQUIRED|WORKFLOW_PLAN_UNKNOWN|workflow:/i);
      }
    });
  });
});
