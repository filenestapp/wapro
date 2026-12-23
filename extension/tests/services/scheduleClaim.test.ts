import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import workflowSchedulerService from '../../src/services/workflowSchedulerService';
import todoSchedulerService from '../../src/services/todoSchedulerService';
import { todoService } from '../../src/services/todoService';
import { workflowService } from '../../src/services/workflowService';
import { authService, type IdentifyUserResponse } from '../../src/services/authService';
import {
  billingService,
  cacheSubscriptionSnapshot,
  type SubscriptionSnapshot,
} from '../../src/services/billingService';
import { apiClient } from '../../src/services/apiClient';
import { actionSyncManager } from '../../src/services/sync/actionSyncManager';
import { todoSyncManager } from '../../src/services/sync/todoSyncManager';
import { websocketService } from '../../src/services/websocketService';
import { webhookService } from '../../src/services/webhookService';
import whatsappService from '../../src/services/whatsapp';
import { hybridDataProvider, useHybridDataProvider, useLocalDataProvider } from '../../src/services/dataProvider';
import { appStartupManager } from '../../src/services/appStartupManager';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';
import {
  closeAllDatabases,
  closeUserDatabase,
  getDatabaseForUser,
  initializeDatabase,
} from '../../src/utils/database';
import { invalidateContactCache } from '../../src/utils/database/contactCache';
import {
  flowPlanUnknownMessage,
  resetFlowAccessPrompts,
  WORKFLOW_PLAN_UNKNOWN,
  WORKFLOW_PLAN_UNKNOWN_CODE,
} from '../../src/pages/Workflows/utils/workflowAccess';

let dbSeq = 0;

function uniqueDbId(prefix: string): string {
  dbSeq += 1;
  return `${prefix}-${Date.now()}-${dbSeq}`;
}

type PlanKind = 'free' | 'pro' | 'business';

function makeSubscription(
  tenantId: number,
  plan: PlanKind,
  overrides: Partial<SubscriptionSnapshot> = {}
): SubscriptionSnapshot {
  const isFree = plan === 'free';
  const isBusiness = plan === 'business';
  const planCode = isFree ? 'free' : isBusiness ? 'business' : 'pro';

  return {
    tenantId,
    planCode,
    effectivePlanCode: planCode,
    planName: isBusiness ? 'Business' : isFree ? 'Free' : 'Pro',
    status: isFree ? 'expired' : 'active',
    billingInterval: 'month',
    seatLimit: isBusiness ? 3 : 1,
    seatsUsed: 1,
    aiCreditsLimit: isBusiness ? 10000 : isFree ? 50 : 2000,
    aiCreditsUsed: 0,
    aiCreditsRemaining: isBusiness ? 10000 : isFree ? 50 : 2000,
    storageLimitMb: isBusiness ? 10240 : isFree ? 100 : 2048,
    periodKey: '2026-12',
    trialEndsAt: null,
    cancelAtPeriodEnd: false,
    hasStripeCustomer: !isFree,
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
    emailVerificationRequired: false,
    ...overrides,
  };
}

function makeSession(
  userId: number,
  tenantId: number,
  plan: PlanKind,
  options: { omitSubscription?: boolean } = {}
): IdentifyUserResponse {
  const isBusiness = plan === 'business';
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
        workflow: true,
        credentials: isBusiness,
        plugins: isBusiness,
        settings: true,
      },
      operations: {
        'bulk-message:send': true,
        'bulk-message:create': true,
        'workflow:create': true,
        'workflow:update': true,
        'workflow:delete': true,
      },
    },
    subscription: options.omitSubscription ? undefined : makeSubscription(tenantId, plan),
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

async function seedAction(
  dbUserId: string,
  id: string,
  config: Record<string, any>,
  overrides: { isDefault?: boolean; name?: string; version?: number } = {}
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
    ...(overrides.version !== undefined ? { version: overrides.version } : {}),
  });
}

async function seedContacts(dbUserId: string, contacts: Array<[string, string]>) {
  const db = getDatabaseForUser(dbUserId);
  for (const [id, name] of contacts) {
    await db.contacts.put(makePersonalContact(id, name));
  }
  invalidateContactCache();
}

async function seedWorkflowTodo(dbUserId: string, id: string, workflowId: string, dueDate?: Date) {
  const db = getDatabaseForUser(dbUserId);
  await db.todos.put({
    id,
    title: `Workflow Todo ${id}`,
    completed: false,
    contactIds: ['111@c.us'],
    dueDate: dueDate ?? new Date(Date.now() - 60_000),
    autoExecute: true,
    executed: false,
    executionConfig: {
      type: 'workflow',
      workflowId,
    },
  });
}

async function seedMessageTodo(
  dbUserId: string,
  id: string,
  contactIds: string[],
  customMessage = 'Scheduled reminder',
  dueDate?: Date
) {
  const db = getDatabaseForUser(dbUserId);
  await db.todos.put({
    id,
    title: `Message Todo ${id}`,
    completed: false,
    contactIds,
    dueDate: dueDate ?? new Date(Date.now() - 60_000),
    autoExecute: true,
    executed: false,
    executionConfig: {
      type: 'message',
      customMessage,
    },
  });
}

describe('Schedule & to-do local claim before execution (#235)', () => {
  let wsA: string;
  let wsB: string;
  let sentTo: string[];
  let onMessageDelay: (() => void | Promise<void>) | null;
  let onSendMessage: ((contactId: string) => void | Promise<void>) | null;

  beforeEach(async () => {
    useLocalDataProvider();
    resetFlowAccessPrompts();
    invalidateContactCache();

    wsA = uniqueDbId('claim-ws-a');
    wsB = uniqueDbId('claim-ws-b');
    sentTo = [];
    onMessageDelay = null;
    onSendMessage = null;

    await initializeDatabase(wsB, { skipDefaults: true });
    await initializeDatabase(wsA, { skipDefaults: true });

    vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined);
    vi.spyOn(websocketService, 'disconnect').mockImplementation(() => {});
    vi.spyOn(websocketService, 'isConnected').mockReturnValue(false);

    vi.spyOn(whatsappService, 'request').mockImplementation(async (apiType: string, payload?: any) => {
      if (apiType === 'SEND_MESSAGE') {
        sentTo.push(payload.contactId);
        if (onSendMessage) {
          await onSendMessage(payload.contactId);
        }
        return { messageSendResult: 'OK', id: `msg-${sentTo.length}` };
      }
      return { success: true };
    });

    vi.spyOn(webhookService, 'callWebhook').mockResolvedValue({
      code: 0,
      data: { ok: true },
      message: 'OK',
    });

    const realSetTimeout = globalThis.setTimeout.bind(globalThis);
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: any, ms?: number, ...args: any[]) => {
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
    workflowSchedulerService.stop();
    todoSchedulerService.stop();
    await syncQueue.clearQueue();
    hybridDataProvider.setOnlineStatus(true);
    hybridDataProvider.setSyncEnabled(true);
    authService.logout();
    authService.cleanup();
    resetFlowAccessPrompts();
    invalidateContactCache();
    await closeAllDatabases();
    vi.restoreAllMocks();
  });

  describe('number switch with first database closed, then back', () => {
    it('Flow: does not re-send after switching WhatsApp numbers (closing DB A) and switching back, then runs at next normal time', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
      await seedContacts(wsB, [['333@c.us', 'Carol']]);
      const pastDue = new Date(Date.now() - 60_000).toISOString();

      await seedAction(wsA, 'flow-switch-close', {
        customMessage: 'Hello {name}',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
      });
      const wsBNextRun = new Date('2027-02-01T00:00:00.000Z').toISOString();
      await seedAction(wsB, 'flow-switch-close', {
        customMessage: 'WS B {name}',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: wsBNextRun, runCount: 0, failureCount: 0 },
      });

      onMessageDelay = async () => {
        authService._applyAuthenticatedSession(makeSession(2, 20, 'pro'));
        await closeUserDatabase(wsA);
        await initializeDatabase(wsB, { skipDefaults: true });
        invalidateContactCache();
      };

      await workflowSchedulerService.checkAndExecuteWorkflows();

      // Only Alice received a message before the switch; Bob got nothing; WS B untouched.
      expect(sentTo).toEqual(['111@c.us']);
      const wsBAction = JSON.parse(String((await getDatabaseForUser(wsB).actions.get('flow-switch-close'))?.action));
      expect(wsBAction.schedule.nextRunAt).toBe(wsBNextRun);
      expect(wsBAction.schedule.runCount).toBe(0);
      expect(await getDatabaseForUser(wsB).campaigns.toArray()).toHaveLength(0);

      // Switch back to number A (reopening DB A from IndexedDB).
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await closeUserDatabase(wsB);
      await initializeDatabase(wsA, { skipDefaults: true });
      invalidateContactCache();

      const storedAfterSwitch = JSON.parse(String((await getDatabaseForUser(wsA).actions.get('flow-switch-close'))?.action));
      expect(new Date(storedAfterSwitch.schedule.nextRunAt).getTime()).toBeGreaterThan(Date.now());
      expect(storedAfterSwitch.schedule.runCount).toBe(1);
      expect(storedAfterSwitch.schedule.failureCount).toBe(1);
      expect(storedAfterSwitch.schedule.lastError).toBe('Workflow run did not complete');

      // Checking again sends nothing for that already-claimed due slot.
      await workflowSchedulerService.checkAndExecuteWorkflows();
      expect(sentTo).toEqual(['111@c.us']);

      // When the next normal time arrives, the Flow runs cleanly again.
      storedAfterSwitch.schedule.nextRunAt = new Date(Date.now() - 1000).toISOString();
      await getDatabaseForUser(wsA).actions.update('flow-switch-close', {
        action: JSON.stringify(storedAfterSwitch),
      });
      workflowSchedulerService.stop();

      await workflowSchedulerService.checkAndExecuteWorkflows();
      expect(sentTo).toEqual(['111@c.us', '111@c.us', '222@c.us']);

      const storedAfterNext = JSON.parse(String((await getDatabaseForUser(wsA).actions.get('flow-switch-close'))?.action));
      expect(storedAfterNext.schedule.runCount).toBe(2);
      expect(storedAfterNext.schedule.failureCount).toBe(0);
      expect(storedAfterNext.schedule.lastError).toBeNull();
      expect(storedAfterNext.schedule.lastClaimId).toBeUndefined();
    });

    it('Workflow to-do: does not re-send after switching with DB A closed and switching back, and stays not completed with honest error', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
      await seedAction(wsA, 'todo-wf-switch', { customMessage: 'Task {name}' });
      await seedWorkflowTodo(wsA, 'todo-wf-1', 'todo-wf-switch');

      onMessageDelay = async () => {
        authService._applyAuthenticatedSession(makeSession(2, 20, 'pro'));
        await closeUserDatabase(wsA);
        await initializeDatabase(wsB, { skipDefaults: true });
        invalidateContactCache();
      };

      await todoSchedulerService.checkAndExecuteTodos();
      expect(sentTo).toEqual(['111@c.us']);
      expect(await getDatabaseForUser(wsB).todos.toArray()).toHaveLength(0);

      // Switch back to number A.
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await closeUserDatabase(wsB);
      await initializeDatabase(wsA, { skipDefaults: true });
      invalidateContactCache();

      const storedTodo = await getDatabaseForUser(wsA).todos.get('todo-wf-1');
      expect(storedTodo?.executed).toBe(true);
      expect(storedTodo?.completed).toBe(false);
      expect(storedTodo?.executionError).toBe('Execution did not complete');

      await todoSchedulerService.checkAndExecuteTodos();
      expect(sentTo).toEqual(['111@c.us']);
    });

    it('Workflow to-do: a switch while its Flow is read after the claim starts nothing in the new workspace', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'todo-wf-late', { customMessage: 'Task {name}' });
      await seedWorkflowTodo(wsA, 'todo-wf-late-1', 'todo-wf-late');

      const readFlow = todoSchedulerService.getWorkflowFromDb.bind(todoSchedulerService);
      let switched = false;
      vi.spyOn(todoSchedulerService, 'getWorkflowFromDb').mockImplementation(async (db: any, id: any) => {
        const flow = await readFlow(db, id);
        const claimed = (await getDatabaseForUser(wsA).todos.get('todo-wf-late-1'))?.executed;
        if (claimed && !switched) {
          switched = true;
          // The new workspace has a Flow with the same id.
          await initializeDatabase(wsB, { skipDefaults: true });
          await seedContacts(wsB, [['111@c.us', 'Alice']]);
          await seedAction(wsB, 'todo-wf-late', { customMessage: 'Other workspace {name}' });
          authService._applyAuthenticatedSession(makeSession(2, 20, 'pro'));
          invalidateContactCache();
        }
        return flow;
      });

      await todoSchedulerService.checkAndExecuteTodos();
      expect(switched).toBe(true);
      expect(sentTo).toEqual([]);

      const storedTodo = await getDatabaseForUser(wsA).todos.get('todo-wf-late-1');
      expect(storedTodo?.executed).toBe(true);
      expect(storedTodo?.completed).toBe(false);
      expect(storedTodo?.executionError).toBeTruthy();
    });

    it('Message to-do (type "message"): claims before first send, stops on number switch with DB A closed, and never sends twice after switching back', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedMessageTodo(wsA, 'todo-msg-1', ['111@c.us', '222@c.us'], 'Follow up now');

      // Switch number and close DB A right after the first recipient is sent (even on same commercial account).
      onSendMessage = async (contactId: string) => {
        if (contactId === '111@c.us') {
          await closeUserDatabase(wsA);
          await initializeDatabase(wsB, { skipDefaults: true });
        }
      };

      await todoSchedulerService.checkAndExecuteTodos();
      expect(sentTo).toEqual(['111@c.us']);
      expect(await getDatabaseForUser(wsB).todos.toArray()).toHaveLength(0);

      // Switch back to number A.
      onSendMessage = null;
      await closeUserDatabase(wsB);
      await initializeDatabase(wsA, { skipDefaults: true });

      const storedTodo = await getDatabaseForUser(wsA).todos.get('todo-msg-1');
      expect(storedTodo?.executed).toBe(true);
      expect(storedTodo?.completed).toBe(false);
      expect(storedTodo?.executionError).toBe('Execution did not complete');

      await todoSchedulerService.checkAndExecuteTodos();
      expect(sentTo).toEqual(['111@c.us']);
    });
  });

  describe('reload during a run', () => {
    it('Flow: does not repeat the due time after a mid-run reload', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
      await seedAction(wsA, 'flow-reload', {
        customMessage: 'Reload {name}',
        schedule: { enabled: true, intervalMinutes: 30, nextRunAt: new Date(Date.now() - 60_000).toISOString() },
      });

      onMessageDelay = async () => {
        // Simulate page reload tearing down session & DB before post-run finalization can write.
        authService.logout();
        await closeUserDatabase(wsA);
      };

      await workflowSchedulerService.checkAndExecuteWorkflows();
      expect(sentTo).toEqual(['111@c.us']);

      // Fresh panel load on the same number.
      workflowSchedulerService.stop();
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await initializeDatabase(wsA, { skipDefaults: true });
      invalidateContactCache();

      const afterReload = JSON.parse(String((await getDatabaseForUser(wsA).actions.get('flow-reload'))?.action));
      expect(new Date(afterReload.schedule.nextRunAt).getTime()).toBeGreaterThan(Date.now());
      expect(afterReload.schedule.failureCount).toBe(1);
      expect(afterReload.schedule.lastError).toBe('Workflow run did not complete');

      await workflowSchedulerService.checkAndExecuteWorkflows();
      expect(sentTo).toEqual(['111@c.us']);
    });

    it('Workflow and message to-dos: stay executed, not completed, with honest error and do not re-send after reload', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
      await seedAction(wsA, 'wf-reload-todo', { customMessage: 'Hello {name}' });
      await seedWorkflowTodo(wsA, 'todo-wf-reload', 'wf-reload-todo', new Date(Date.now() - 120_000));
      await seedMessageTodo(wsA, 'todo-msg-reload', ['111@c.us', '222@c.us'], 'Ping', new Date(Date.now() - 60_000));

      // Reload mid-run during workflow to-do.
      onMessageDelay = async () => {
        authService.logout();
        await closeUserDatabase(wsA);
      };
      await todoSchedulerService.checkAndExecuteTodos();
      expect(sentTo).toEqual(['111@c.us']);

      // Reopen after reload.
      todoSchedulerService.stop();
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await initializeDatabase(wsA, { skipDefaults: true });
      invalidateContactCache();

      const wfTodo = await getDatabaseForUser(wsA).todos.get('todo-wf-reload');
      expect(wfTodo?.executed).toBe(true);
      expect(wfTodo?.completed).toBe(false);
      expect(wfTodo?.executionError).toBe('Execution did not complete');

      // Now reload mid-run during message to-do (the workflow to-do must NOT run again).
      onSendMessage = async (contactId: string) => {
        if (contactId === '111@c.us') {
          authService.logout();
          await closeUserDatabase(wsA);
        }
      };
      await todoSchedulerService.checkAndExecuteTodos();
      expect(sentTo).toEqual(['111@c.us', '111@c.us']);

      // Reopen again: neither to-do runs again, and both show not completed + honest error.
      onSendMessage = null;
      todoSchedulerService.stop();
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await initializeDatabase(wsA, { skipDefaults: true });
      invalidateContactCache();

      const msgTodo = await getDatabaseForUser(wsA).todos.get('todo-msg-reload');
      expect(msgTodo?.executed).toBe(true);
      expect(msgTodo?.completed).toBe(false);
      expect(msgTodo?.executionError).toBe('Execution did not complete');

      await todoSchedulerService.checkAndExecuteTodos();
      expect(sentTo).toEqual(['111@c.us', '111@c.us']);
    });
  });

  describe('claim cannot be saved: nothing is sent', () => {
    it('Flow: sends nothing when the claim write fails or the database is closed', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      const pastDue = new Date(Date.now() - 60_000).toISOString();
      await seedAction(wsA, 'flow-claim-fail', {
        customMessage: 'Hello {name}',
        schedule: { enabled: true, intervalMinutes: 30, nextRunAt: pastDue },
      });

      const dbA = getDatabaseForUser(wsA);
      const updateSpy = vi.spyOn(dbA.actions, 'update').mockRejectedValueOnce(new Error('Disk full'));

      await workflowSchedulerService.checkAndExecuteWorkflows();

      expect(updateSpy).toHaveBeenCalledTimes(1);
      expect(sentTo).toEqual([]);
      expect(await dbA.campaigns.toArray()).toHaveLength(0);
      const unchanged = JSON.parse(String((await dbA.actions.get('flow-claim-fail'))?.action));
      expect(unchanged.schedule.nextRunAt).toBe(pastDue);

      // Closed DB also sends nothing.
      await closeUserDatabase(wsA);
      await workflowSchedulerService.executeWorkflow({
        id: 'flow-claim-fail',
        name: 'flow-claim-fail',
        action: JSON.stringify(unchanged),
      });
      expect(sentTo).toEqual([]);
    });

    it('Workflow and message to-dos: send nothing when the claim write fails', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'wf-for-todo-fail', { customMessage: 'Hello {name}' });
      await seedWorkflowTodo(wsA, 'todo-wf-claim-fail', 'wf-for-todo-fail');
      await seedMessageTodo(wsA, 'todo-msg-claim-fail', ['111@c.us'], 'Reminder');

      const dbA = getDatabaseForUser(wsA);
      vi.spyOn(dbA.todos, 'update').mockRejectedValue(new Error('QuotaExceededError'));

      await todoSchedulerService.checkAndExecuteTodos();

      expect(sentTo).toEqual([]);
      expect(await dbA.campaigns.toArray()).toHaveLength(0);
      expect((await dbA.todos.get('todo-wf-claim-fail'))?.executed).toBe(false);
      expect((await dbA.todos.get('todo-msg-claim-fail'))?.executed).toBe(false);
    });
  });

  describe('unknown plan stays due and runs once later', () => {
    it('decides plan before claiming so unknown plan leaves due time and DB version untouched, makes one request, and runs once when known', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro', { omitSubscription: true }));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      const pastDue = new Date(Date.now() - 60_000).toISOString();
      await seedAction(wsA, 'flow-unknown-1', {
        customMessage: 'One {name}',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
      });
      await seedAction(wsA, 'flow-unknown-2', {
        customMessage: 'Two {name}',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
      });
      await seedWorkflowTodo(wsA, 'todo-unknown-1', 'flow-unknown-1');
      await seedWorkflowTodo(wsA, 'todo-unknown-2', 'flow-unknown-2');

      const dbA = getDatabaseForUser(wsA);
      const flowVersionBefore = (await dbA.actions.get('flow-unknown-1'))?.version;
      const todoVersionBefore = (await dbA.todos.get('todo-unknown-1'))?.version;

      const getSubSpy = vi.spyOn(billingService, 'getSubscription').mockRejectedValue(new Error('Offline'));

      await workflowSchedulerService.checkAndExecuteWorkflows();
      expect(getSubSpy).toHaveBeenCalledTimes(1);
      expect(sentTo).toEqual([]);
      expect((await dbA.actions.get('flow-unknown-1'))?.version).toBe(flowVersionBefore);
      expect(JSON.parse(String((await dbA.actions.get('flow-unknown-1'))?.action)).schedule.nextRunAt).toBe(pastDue);

      getSubSpy.mockClear();
      await todoSchedulerService.checkAndExecuteTodos();
      expect(getSubSpy).toHaveBeenCalledTimes(1);
      expect(sentTo).toEqual([]);
      expect((await dbA.todos.get('todo-unknown-1'))?.version).toBe(todoVersionBefore);
      expect((await dbA.todos.get('todo-unknown-1'))?.executed).toBe(false);

      // Plan resolves to Pro: each runs once and not a second time.
      cacheSubscriptionSnapshot(makeSubscription(10, 'pro'));
      await workflowSchedulerService.checkAndExecuteWorkflows();
      await workflowSchedulerService.checkAndExecuteWorkflows();
      expect(sentTo).toEqual(['111@c.us', '111@c.us']);

      sentTo = [];
      await todoSchedulerService.checkAndExecuteTodos();
      await todoSchedulerService.checkAndExecuteTodos();
      expect(sentTo).toEqual(['111@c.us', '111@c.us']);
      expect((await dbA.todos.get('todo-unknown-1'))?.completed).toBe(true);
      expect((await dbA.todos.get('todo-unknown-2'))?.completed).toBe(true);
    });
  });

  describe('overlapping checks start at most one run', () => {
    it('Flow: concurrent checks and a check firing after the interval elapses mid-run produce only one run', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
      await seedAction(wsA, 'flow-overlap', {
        customMessage: 'Overlap {name}',
        schedule: { enabled: true, intervalMinutes: 1, nextRunAt: new Date(Date.now() - 60_000).toISOString() },
      });

      const dbA = getDatabaseForUser(wsA);
      let secondCheckWhileSlowRan = false;

      onMessageDelay = async () => {
        // Simulate a slow run taking longer than the 1-minute interval: nextRunAt is due again
        // while the first run is still in progress.
        const current = await dbA.actions.get('flow-overlap');
        const parsed = JSON.parse(String(current?.action));
        parsed.schedule.nextRunAt = new Date(Date.now() - 1000).toISOString();
        await dbA.actions.update('flow-overlap', { action: JSON.stringify(parsed) });

        await workflowSchedulerService.checkAndExecuteWorkflows();
        secondCheckWhileSlowRan = true;
      };

      // Also fire two checks simultaneously at the start.
      await Promise.all([
        workflowSchedulerService.checkAndExecuteWorkflows(),
        workflowSchedulerService.checkAndExecuteWorkflows(),
      ]);

      expect(secondCheckWhileSlowRan).toBe(true);
      expect(sentTo).toEqual(['111@c.us', '222@c.us']);
      expect(await dbA.campaigns.toArray()).toHaveLength(1);
      const after = JSON.parse(String((await dbA.actions.get('flow-overlap'))?.action));
      expect(after.schedule.runCount).toBe(1);
      expect(after.schedule.failureCount).toBe(0);
      expect(after.schedule.lastError).toBeNull();
    });

    it('To-dos (workflow and message): concurrent checks produce only one run', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'wf-todo-overlap', { customMessage: 'WF {name}' });
      await seedWorkflowTodo(wsA, 'todo-wf-overlap', 'wf-todo-overlap');
      await seedMessageTodo(wsA, 'todo-msg-overlap', ['111@c.us'], 'Msg once');

      await Promise.all([
        todoSchedulerService.checkAndExecuteTodos(),
        todoSchedulerService.checkAndExecuteTodos(),
        todoSchedulerService.checkAndExecuteTodos(),
      ]);

      expect(sentTo).toEqual(['111@c.us', '111@c.us']);
      const dbA = getDatabaseForUser(wsA);
      expect((await dbA.todos.get('todo-wf-overlap'))?.completed).toBe(true);
      expect((await dbA.todos.get('todo-msg-overlap'))?.completed).toBe(true);
      expect((await dbA.todos.get('todo-msg-overlap'))?.executionError).toBeNull();
    });

    it('atomic DB claim transactions let only one concurrent caller claim the same record', async () => {
      const dbA = getDatabaseForUser(wsA);
      const pastDue = new Date(Date.now() - 60_000).toISOString();
      await seedAction(wsA, 'flow-race', {
        customMessage: 'Race',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
      });
      await seedMessageTodo(wsA, 'todo-race', ['111@c.us'], 'Race');

      const now = new Date();
      const flowClaims = await Promise.all([
        workflowSchedulerService.claimWorkflowRun(dbA, 'flow-race', now),
        workflowSchedulerService.claimWorkflowRun(dbA, 'flow-race', now),
        workflowSchedulerService.claimWorkflowRun(dbA, 'flow-race', now),
      ]);
      expect(flowClaims.filter((c) => c.claimed)).toHaveLength(1);

      const todoClaims = await Promise.all([
        todoSchedulerService.claimTodoRun(dbA, 'todo-race', now),
        todoSchedulerService.claimTodoRun(dbA, 'todo-race', now),
        todoSchedulerService.claimTodoRun(dbA, 'todo-race', now),
      ]);
      expect(todoClaims.filter((c) => c.claimed)).toHaveLength(1);
    });
  });

  describe('schedule and to-do edits, disables, and deletions during a run are kept', () => {
    it('keeps a UI-style schedule edit made during a run without moving nextRunAt a second time', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
      await seedAction(wsA, 'flow-edit-ui', {
        customMessage: 'Original {name}',
        schedule: { enabled: true, intervalMinutes: 30, nextRunAt: new Date(Date.now() - 60_000).toISOString() },
      });

      const dbA = getDatabaseForUser(wsA);
      const editedNextRunAt = new Date(Date.now() + 3 * 60 * 60_000).toISOString();

      onMessageDelay = async () => {
        await dbA.actions.update('flow-edit-ui', {
          action: JSON.stringify({
            customMessage: 'Edited {name}',
            schedule: {
              enabled: true,
              type: 'interval',
              intervalMinutes: 180,
              nextRunAt: editedNextRunAt,
            },
          }),
        });
      };

      await workflowSchedulerService.checkAndExecuteWorkflows();

      expect(sentTo).toEqual(['111@c.us', '222@c.us']);
      const finalAction = JSON.parse(String((await dbA.actions.get('flow-edit-ui'))?.action));
      expect(finalAction.customMessage).toBe('Edited {name}');
      expect(finalAction.schedule.intervalMinutes).toBe(180);
      expect(finalAction.schedule.nextRunAt).toBe(editedNextRunAt);
    });

    it('keeps an in-place schedule edit made during a run and records outcome without moving nextRunAt again', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
      await seedAction(wsA, 'flow-edit-inplace', {
        customMessage: 'Original {name}',
        schedule: { enabled: true, intervalMinutes: 30, nextRunAt: new Date(Date.now() - 60_000).toISOString() },
      });

      const dbA = getDatabaseForUser(wsA);
      const editedNextRunAt = new Date(Date.now() + 2 * 60 * 60_000).toISOString();

      onMessageDelay = async () => {
        const current = await dbA.actions.get('flow-edit-inplace');
        const data = JSON.parse(String(current?.action));
        data.schedule.intervalMinutes = 120;
        data.schedule.nextRunAt = editedNextRunAt;
        await dbA.actions.update('flow-edit-inplace', { action: JSON.stringify(data) });
      };

      await workflowSchedulerService.checkAndExecuteWorkflows();

      const finalAction = JSON.parse(String((await dbA.actions.get('flow-edit-inplace'))?.action));
      expect(finalAction.schedule.intervalMinutes).toBe(120);
      expect(finalAction.schedule.nextRunAt).toBe(editedNextRunAt);
      expect(finalAction.schedule.runCount).toBe(1);
      expect(finalAction.schedule.failureCount).toBe(0);
      expect(finalAction.schedule.lastError).toBeNull();
    });

    it('keeps a schedule disabled during a run', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
      const pastDue = new Date(Date.now() - 60_000).toISOString();
      await seedAction(wsA, 'flow-disable', {
        customMessage: 'Disable {name}',
        schedule: { enabled: true, intervalMinutes: 30, nextRunAt: pastDue },
      });

      const dbA = getDatabaseForUser(wsA);
      onMessageDelay = async () => {
        await dbA.actions.update('flow-disable', {
          action: JSON.stringify({
            customMessage: 'Disable {name}',
            schedule: { enabled: false, intervalMinutes: 0 },
          }),
        });
      };

      await workflowSchedulerService.checkAndExecuteWorkflows();

      const disabled = JSON.parse(String((await dbA.actions.get('flow-disable'))?.action));
      expect(disabled.schedule.enabled).toBe(false);
      expect(disabled.schedule.nextRunAt).toBeUndefined();
    });

    it('does not recreate a Flow deleted during a run', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
      const pastDue = new Date(Date.now() - 60_000).toISOString();
      await seedAction(wsA, 'flow-delete', {
        customMessage: 'Delete {name}',
        schedule: { enabled: true, intervalMinutes: 30, nextRunAt: pastDue },
      });

      const dbA = getDatabaseForUser(wsA);
      onMessageDelay = async () => {
        await dbA.actions.delete('flow-delete');
      };

      await workflowSchedulerService.checkAndExecuteWorkflows();

      expect(await dbA.actions.get('flow-delete')).toBeUndefined();
    });

    it('keeps to-do edits and deletions made during a run', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice'], ['222@c.us', 'Bob']]);
      await seedAction(wsA, 'wf-todo-edit', { customMessage: 'Hi {name}' });
      await seedWorkflowTodo(wsA, 'todo-edit', 'wf-todo-edit', new Date(Date.now() - 120_000));
      await seedWorkflowTodo(wsA, 'todo-delete', 'wf-todo-edit', new Date(Date.now() - 60_000));

      const dbA = getDatabaseForUser(wsA);
      onMessageDelay = async () => {
        await dbA.todos.update('todo-edit', { title: 'Renamed during run' });
        onMessageDelay = async () => {
          await dbA.todos.delete('todo-delete');
        };
      };

      await todoSchedulerService.checkAndExecuteTodos();

      const edited = await dbA.todos.get('todo-edit');
      expect(edited?.title).toBe('Renamed during run');
      expect(edited?.executed).toBe(true);
      expect(edited?.completed).toBe(true);
      expect(edited?.executionError).toBeNull();
      expect(await dbA.todos.get('todo-delete')).toBeUndefined();
    });
  });

  describe('cloud sync version protection', () => {
    it('local claim bumps version so pulling an older cloud copy does not undo the Flow or to-do claim', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      const dbA = getDatabaseForUser(wsA);
      const pastDue = new Date(Date.now() - 60_000).toISOString();

      await seedAction(wsA, 'flow-sync-claim', {
        customMessage: 'Sync {name}',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
      }, { version: 3 });
      await dbA.todos.put({
        id: 'todo-sync-claim',
        title: 'Sync todo',
        completed: false,
        contactIds: ['111@c.us'],
        dueDate: new Date(Date.now() - 60_000),
        autoExecute: true,
        executed: false,
        executionConfig: { type: 'message', customMessage: 'Hi' },
        version: 3,
      });

      const flowClaim = await workflowSchedulerService.claimWorkflowRun(dbA, 'flow-sync-claim', new Date());
      const todoClaim = await todoSchedulerService.claimTodoRun(dbA, 'todo-sync-claim', new Date());
      expect(flowClaim.claimed).toBe(true);
      expect(todoClaim.claimed).toBe(true);

      const claimedAction = await dbA.actions.get('flow-sync-claim');
      const claimedTodo = await dbA.todos.get('todo-sync-claim');
      expect(claimedAction?.version).toBe(4);
      expect(claimedTodo?.version).toBe(4);
      const claimedNextRunAt = JSON.parse(String(claimedAction?.action)).schedule.nextRunAt;

      // Simulate a sync pulling the stale version 3 cloud records for the same workspace.
      vi.spyOn(apiClient, 'request').mockImplementation(async (path: string, options?: any) => {
        if (path.startsWith('/user/sync/actions') && options?.method === 'POST') {
          return { code: 0, message: 'ok', data: { synced: [], conflicts: [] } } as any;
        }
        if (path.startsWith('/user/sync/actions')) {
          return {
            code: 0,
            message: 'ok',
            data: {
              actions: [{
                id: 'flow-sync-claim',
                name: 'flow-sync-claim',
                action: JSON.stringify({
                  customMessage: 'Sync {name}',
                  schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
                }),
                checked: 1,
                icon: '',
                label: 'frontend',
                description: '',
                isDefault: false,
                priority: 1,
                version: 3,
                updatedAt: new Date(Date.now() - 120_000),
              }],
            },
          } as any;
        }
        if (path.startsWith('/user/sync/todos') && options?.method === 'POST') {
          return { code: 0, message: 'ok', data: { synced: [], conflicts: [] } } as any;
        }
        if (path.startsWith('/user/sync/todos')) {
          return {
            code: 0,
            message: 'ok',
            data: {
              todos: [{
                id: 'todo-sync-claim',
                deleted: false,
                payload: {
                  title: 'Sync todo',
                  completed: false,
                  dueDate: pastDue,
                  contactIds: ['111@c.us'],
                  autoExecute: true,
                  executed: false,
                  executionConfig: { type: 'message', customMessage: 'Hi' },
                },
                source: 'remote',
                updatedAt: new Date(Date.now() - 120_000).toISOString(),
                version: 3,
              }],
            },
          } as any;
        }
        return { code: 0, message: 'ok', data: {} } as any;
      });

      await actionSyncManager.performSync();
      await todoSyncManager.performSync();

      const actionAfterSync = await dbA.actions.get('flow-sync-claim');
      expect(actionAfterSync?.version).toBe(4);
      expect(JSON.parse(String(actionAfterSync?.action)).schedule.nextRunAt).toBe(claimedNextRunAt);

      const todoAfterSync = await dbA.todos.get('todo-sync-claim');
      expect(todoAfterSync?.version).toBe(4);
      expect(todoAfterSync?.executed).toBe(true);
      expect(todoAfterSync?.completed).toBe(false);
      expect(todoAfterSync?.executionError).toBe('Execution did not complete');
    });
  });

  describe('to-dos of an account with several devices (#238)', () => {
    it('runs only a to-do that this device planned', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      const dbA = getDatabaseForUser(wsA);
      await seedMessageTodo(wsA, 'todo-here', ['111@c.us'], 'Here');
      await seedMessageTodo(wsA, 'todo-laptop', ['222@c.us'], 'Laptop');
      await dbA.todos.update('todo-laptop', { 'executionConfig.deviceId': 'laptop' } as any);

      await todoSchedulerService.checkAndExecuteTodos();

      expect(sentTo).toEqual(['111@c.us']);
      expect((await dbA.todos.get('todo-laptop'))?.executed).toBeFalsy();
    });

    it('a cloud copy with a higher version that was read before the claim does not undo it', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      const dbA = getDatabaseForUser(wsA);
      await seedMessageTodo(wsA, 'todo-behind', ['111@c.us'], 'Behind');
      const seeded = (await dbA.todos.get('todo-behind'))!;
      const claim = await todoSchedulerService.claimTodoRun(dbA, 'todo-behind', new Date());
      expect(claim.claimed).toBe(true);
      vi.spyOn(apiClient, 'request').mockImplementation(async (path: string, options?: any) => ({
        code: 0, message: 'ok',
        data: options?.method === 'POST' ? { synced: [], conflicts: [] } : {
          todos: [{ ...JSON.parse(JSON.stringify(seeded)), executed: false, executedAt: null, deleted: false,
            version: 9, updatedAt: new Date(Date.now() + 60_000).toISOString() }],
        },
      }) as any);

      await todoSyncManager.performSync();
      expect(await dbA.todos.get('todo-behind')).toMatchObject({ version: 9, executed: true, executedAt: claim.executedAt });
      await todoSchedulerService.checkAndExecuteTodos();
      expect(sentTo).toEqual([]);
    });

    describe('asks the cloud before a to-do is sent (#243)', () => {
      const cloudAnswers = async (answer: () => Promise<any[]>) => {
        authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
        const dbA = getDatabaseForUser(wsA);
        await dbA.settings.put({ key: 'cloudSyncEnabled', value: true, updatedAt: new Date() });
        vi.spyOn(apiClient, 'request').mockImplementation(async (path: string, options?: any) => ({
          code: 0, message: 'ok',
          data: path.startsWith('/user/sync/todos') && options?.method !== 'POST' ? { todos: await answer() } : { synced: [], conflicts: [] },
        }) as any);
        return dbA;
      };
      const later = () => new Date(Date.now() + 60_000).toISOString();

      it('does not send a to-do that was deleted or completed on another device', async () => {
        await seedMessageTodo(wsA, 'todo-deleted', ['111@c.us'], 'Deleted');
        await seedMessageTodo(wsA, 'todo-done', ['222@c.us'], 'Done');
        const dbA = await cloudAnswers(async () => [
          { id: 'todo-deleted', title: 'x', deleted: true, version: 9, updatedAt: later() },
          { id: 'todo-done', title: 'x', completed: true, deleted: false, version: 9, updatedAt: later() },
        ]);
        await todoSchedulerService.checkAndExecuteTodos();
        expect(sentTo).toEqual([]);
        expect(await dbA.todos.get('todo-deleted')).toBeUndefined();
        expect((await dbA.todos.get('todo-done'))?.completed).toBe(true);
      });

      it.each(['fails', 'never comes'])('waits when the answer %s, and sends once after ten minutes', async kind => {
        await seedMessageTodo(wsA, 'todo-wait', ['111@c.us'], 'Wait');
        await cloudAnswers(async () => { throw new Error('unreachable'); });
        if (kind === 'never comes') vi.spyOn(todoSyncManager, 'performSync').mockReturnValue(new Promise(() => {}));
        const start = Date.now();
        const clock = vi.spyOn(Date, 'now');
        const realSetTimeout = globalThis.setTimeout;
        vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: any, ms?: number, ...args: any[]) =>
          realSetTimeout(run, ms === 15_000 ? 0 : ms, ...args)) as any);
        const checkAt = async (minutes: number) => {
          clock.mockImplementation(() => start + minutes * 60_000);
          await todoSchedulerService.checkAndExecuteTodos();
        };
        await checkAt(0);
        await checkAt(9);
        expect(sentTo).toEqual([]);
        await checkAt(10);
        expect(sentTo).toEqual(['111@c.us']);
        await checkAt(11);
        expect(sentTo).toEqual(['111@c.us']);
      });
    });

    it('after a restart, sends queued to-dos as they are now and nothing for a deleted one', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      const dbA = getDatabaseForUser(wsA);
      await dbA.settings.put({ key: 'cloudSyncEnabled', value: true, updatedAt: new Date() });
      await syncQueue.clearQueue();
      await seedMessageTodo(wsA, 'todo-new', ['111@c.us'], 'New');
      await seedMessageTodo(wsA, 'todo-edited', ['111@c.us'], 'Edited');
      const stale = (await dbA.todos.get('todo-new'))!;
      await dbA.todos.update('todo-new', { completed: true });
      await dbA.todos.update('todo-edited', { completed: true });
      const queued = { entityType: 'todo', timestamp: 1, retryCount: 0 };
      await dbA.syncQueue.bulkAdd([
        { ...queued, id: 'q1', operationType: 'create', entityId: 'todo-new', payload: stale },
        { ...queued, id: 'q2', operationType: 'update', entityId: 'todo-edited', payload: { id: 'todo-edited' } },
        { ...queued, id: 'q3', operationType: 'create', entityId: 'todo-gone', payload: { ...stale, id: 'todo-gone' } },
      ] as any);
      const sent: any[] = [];
      vi.spyOn(apiClient, 'request').mockImplementation(async (path: string, options?: any) => {
        if (path.startsWith('/user/todos')) sent.push([options.method, options.body.id ?? path.split('/').pop(), options.body.completed]);
        return { code: 0, message: 'ok', data: { ...options?.body } } as any;
      });
      vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null as any);

      await (appStartupManager as any).rebuildSyncQueue();

      expect(sent).toEqual([['POST', 'todo-new', true], ['PATCH', 'todo-edited', true]]);
      expect(await dbA.syncQueue.count()).toBe(0);
    });

    it.each(['completed', 'deleted'])('a queued first update does not undo a to-do that was %s since', async change => {
      useHybridDataProvider();
      hybridDataProvider.setOnlineStatus(true);
      hybridDataProvider.setSyncEnabled(true);
      try {
        authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
        const dbA = getDatabaseForUser(wsA);
        await dbA.settings.put({ key: 'cloudSyncEnabled', value: true, updatedAt: new Date() });
        await seedMessageTodo(wsA, 'todo-replay', ['111@c.us'], 'Replay');
        await syncQueue.clearQueue();
        const bodies: any[] = [];
        let failed = false;
        vi.spyOn(apiClient, 'request').mockImplementation(async (_path: string, options?: any) => {
          if (options?.method === 'PATCH') {
            if (!failed) {
              failed = true;
              throw new Error('Network offline');
            }
            bodies.push(options.body);
          }
          return { code: 0, message: 'ok', data: { id: 'todo-replay', ...options?.body, updatedAt: new Date().toISOString() } } as any;
        });

        await todoService.update('todo-replay', { executed: true, executedAt: new Date(), completed: false });
        await vi.waitFor(() => expect(syncQueue.getQueueSize()).toBe(1));
        if (change === 'completed') await todoService.update('todo-replay', { completed: true });
        else await todoService.delete('todo-replay');
        await syncQueue.processQueue();

        expect(syncQueue.getQueueSize()).toBe(0);
        expect(bodies.map(body => body.completed)).toEqual(change === 'completed' ? [true, true] : []);
      } finally {
        await syncQueue.clearQueue();
        useLocalDataProvider();
      }
    });
  });

  describe('to-do claim remote update before first message', () => {
    it('runs claim, then remote update (keeping autoExecute and executionConfig), then first message', async () => {
      useHybridDataProvider();
      hybridDataProvider.setOnlineStatus(true);
      hybridDataProvider.setSyncEnabled(true);
      try {
        authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
        const dbA = getDatabaseForUser(wsA);
        await dbA.settings.put({ key: 'cloudSyncEnabled', value: true, updatedAt: new Date() });
        await seedMessageTodo(wsA, 'todo-remote-order', ['111@c.us'], 'Order check');

        const events: string[] = [];
        const patchBodies: any[] = [];

        const realUpdate = dbA.todos.update.bind(dbA.todos);
        vi.spyOn(dbA.todos, 'update').mockImplementation((async (key: any, changes: any) => {
          const result = await realUpdate(key, changes);
          if (key === 'todo-remote-order' && changes?.executed === true && changes?.completed === false) {
            events.push('claim');
          }
          return result;
        }) as any);

        vi.spyOn(apiClient, 'request').mockImplementation(async (path: string, options?: any) => {
          if (path === '/user/todos/todo-remote-order' && options?.method === 'PATCH') {
            events.push('remote-update');
            patchBodies.push(options.body);
            return {
              code: 0,
              message: 'ok',
              data: {
                id: 'todo-remote-order',
                ...options.body,
                updatedAt: new Date().toISOString(),
              },
            } as any;
          }
          return { code: 0, message: 'ok', data: {} } as any;
        });

        onSendMessage = () => {
          events.push('first-message');
        };

        await todoSchedulerService.checkAndExecuteTodos();

        expect(events).toEqual(['claim', 'remote-update', 'first-message', 'remote-update']);
        expect(sentTo).toEqual(['111@c.us']);
        expect(patchBodies).toHaveLength(2);
        expect(patchBodies[0]).toMatchObject({
          title: 'Message Todo todo-remote-order',
          autoExecute: true,
          executionConfig: { type: 'message', customMessage: 'Order check' },
          executed: true,
          completed: false,
          executionError: 'Execution did not complete',
        });
        expect(patchBodies[0].executedAt).toBeTruthy();
        expect(patchBodies[1]).toMatchObject({
          autoExecute: true,
          executionConfig: { type: 'message', customMessage: 'Order check' },
          executed: true,
          completed: true,
          executionError: null,
        });
      } finally {
        useLocalDataProvider();
      }
    });

    it('still sends once and never starts twice when remote update fails or todoService.update rejects', async () => {
      useHybridDataProvider();
      hybridDataProvider.setOnlineStatus(true);
      hybridDataProvider.setSyncEnabled(true);
      try {
        authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
        const dbA = getDatabaseForUser(wsA);
        await dbA.settings.put({ key: 'cloudSyncEnabled', value: true, updatedAt: new Date() });
        await seedMessageTodo(wsA, 'todo-remote-fail', ['111@c.us'], 'Remote fail', new Date(Date.now() - 120_000));
        await seedMessageTodo(wsA, 'todo-update-reject', ['222@c.us'], 'Update reject', new Date(Date.now() - 60_000));

        vi.spyOn(apiClient, 'request').mockImplementation(async (path: string, options?: any) => {
          if (path === '/user/todos/todo-remote-fail' && options?.method === 'PATCH') {
            throw new Error('Network offline');
          }
          return {
            code: 0,
            message: 'ok',
            data: {
              id: path.split('/').pop(),
              ...(options?.body || {}),
              updatedAt: new Date().toISOString(),
            },
          } as any;
        });

        const realTodoUpdate = todoService.update.bind(todoService);
        let rejectedOnce = false;
        vi.spyOn(todoService, 'update').mockImplementation(async (id, payload) => {
          if (id === 'todo-update-reject' && !rejectedOnce) {
            rejectedOnce = true;
            throw new Error('Remote provider failed');
          }
          return await realTodoUpdate(id, payload);
        });

        await todoSchedulerService.checkAndExecuteTodos();
        await todoSchedulerService.checkAndExecuteTodos();

        expect(rejectedOnce).toBe(true);
        expect(sentTo).toEqual(['111@c.us', '222@c.us']);

        const first = await dbA.todos.get('todo-remote-fail');
        const second = await dbA.todos.get('todo-update-reject');
        expect(first?.executed).toBe(true);
        expect(first?.completed).toBe(true);
        expect(first?.executionError).toBeNull();
        expect(second?.executed).toBe(true);
        expect(second?.completed).toBe(true);
        expect(second?.executionError).toBeNull();
      } finally {
        useLocalDataProvider();
      }
    });

    it('re-checks session and database after claim remote update and skips sending if switched', async () => {
      useHybridDataProvider();
      hybridDataProvider.setOnlineStatus(true);
      hybridDataProvider.setSyncEnabled(true);
      try {
        authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
        const dbA = getDatabaseForUser(wsA);
        await dbA.settings.put({ key: 'cloudSyncEnabled', value: true, updatedAt: new Date() });
        await seedMessageTodo(wsA, 'todo-switch-after-sync', ['111@c.us'], 'Must not send');

        vi.spyOn(apiClient, 'request').mockImplementation(async (path: string, options?: any) => {
          if (path === '/user/todos/todo-switch-after-sync' && options?.method === 'PATCH') {
            await closeUserDatabase(wsA);
            await initializeDatabase(wsB, { skipDefaults: true });
            return {
              code: 0,
              message: 'ok',
              data: {
                id: 'todo-switch-after-sync',
                ...options.body,
                updatedAt: new Date().toISOString(),
              },
            } as any;
          }
          return { code: 0, message: 'ok', data: {} } as any;
        });

        await todoSchedulerService.checkAndExecuteTodos();
        expect(sentTo).toEqual([]);

        // Switching back still does not send because the claim was persisted before sync.
        await closeUserDatabase(wsB);
        await initializeDatabase(wsA, { skipDefaults: true });
        const stored = await getDatabaseForUser(wsA).todos.get('todo-switch-after-sync');
        expect(stored?.executed).toBe(true);
        expect(stored?.completed).toBe(false);
        expect(stored?.executionError).toBe('Execution did not complete');

        await todoSchedulerService.checkAndExecuteTodos();
        expect(sentTo).toEqual([]);
      } finally {
        useLocalDataProvider();
      }
    });
  });

  describe('editor save between transaction and second write is kept', () => {
    it('finalizeWorkflowRun skips hybridDataProvider.actions.update when the user saves between the two writes', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      await seedAction(wsA, 'flow-between-writes', {
        customMessage: 'Original {name}',
        schedule: { enabled: true, intervalMinutes: 30, nextRunAt: new Date(Date.now() - 60_000).toISOString() },
      });

      const dbA = getDatabaseForUser(wsA);
      const editedActionJson = JSON.stringify({
        customMessage: 'Editor save between writes {name}',
        schedule: {
          enabled: true,
          intervalMinutes: 90,
          nextRunAt: new Date(Date.now() + 90 * 60_000).toISOString(),
        },
      });

      const realTransaction = dbA.transaction.bind(dbA);
      let editorSaved = false;
      vi.spyOn(dbA, 'transaction').mockImplementation((async (...args: any[]) => {
        const result = await (realTransaction as any)(...args);
        if (!editorSaved && args[1] === dbA.actions) {
          const stored = await dbA.actions.get('flow-between-writes');
          const parsed = stored ? JSON.parse(String(stored.action)) : null;
          if (parsed?.schedule?.runCount === 1 && parsed?.schedule?.lastClaimId === undefined) {
            editorSaved = true;
            await dbA.actions.update('flow-between-writes', { action: editedActionJson });
          }
        }
        return result;
      }) as any);

      const hybridUpdateSpy = vi.spyOn(hybridDataProvider.actions, 'update');

      await workflowSchedulerService.checkAndExecuteWorkflows();

      expect(editorSaved).toBe(true);
      expect(sentTo).toEqual(['111@c.us']);
      expect(hybridUpdateSpy).not.toHaveBeenCalled();
      expect((await dbA.actions.get('flow-between-writes'))?.action).toBe(editedActionJson);
    });

    it('refused branch skips hybridDataProvider.actions.update when the user saves between the two writes', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'free'));
      await seedAction(wsA, 'flow-refused-between-writes', {
        customMessage: 'Original {name}',
        schedule: { enabled: true, intervalMinutes: 30, nextRunAt: new Date(Date.now() - 60_000).toISOString() },
      });

      const dbA = getDatabaseForUser(wsA);
      const editedActionJson = JSON.stringify({
        customMessage: 'Editor save after refusal {name}',
        schedule: {
          enabled: false,
          intervalMinutes: 0,
        },
      });

      const realTransaction = dbA.transaction.bind(dbA);
      let editorSaved = false;
      vi.spyOn(dbA, 'transaction').mockImplementation((async (...args: any[]) => {
        const result = await (realTransaction as any)(...args);
        if (!editorSaved && args[1] === dbA.actions) {
          const stored = await dbA.actions.get('flow-refused-between-writes');
          const parsed = stored ? JSON.parse(String(stored.action)) : null;
          if (parsed?.schedule?.runCount === 1 && parsed?.schedule?.lastClaimId === undefined) {
            editorSaved = true;
            await dbA.actions.update('flow-refused-between-writes', { action: editedActionJson });
          }
        }
        return result;
      }) as any);

      const hybridUpdateSpy = vi.spyOn(hybridDataProvider.actions, 'update');

      await workflowSchedulerService.checkAndExecuteWorkflows();

      expect(editorSaved).toBe(true);
      expect(sentTo).toEqual([]);
      expect(hybridUpdateSpy).not.toHaveBeenCalled();
      expect((await dbA.actions.get('flow-refused-between-writes'))?.action).toBe(editedActionJson);
    });
  });

  describe('post-claim plan unknown does not roll back', () => {
    it('records the run as not completed and keeps the due time used for both Flow and workflow to-do', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      const dbA = getDatabaseForUser(wsA);
      const pastDue = new Date(Date.now() - 60_000).toISOString();

      await seedAction(wsA, 'flow-post-claim-unknown', {
        customMessage: 'Hi',
        schedule: { enabled: true, intervalMinutes: 60, nextRunAt: pastDue },
      });
      await seedAction(wsA, 'wf-post-claim-todo', { customMessage: 'Hi' });
      await seedWorkflowTodo(wsA, 'todo-post-claim-unknown', 'wf-post-claim-todo');

      const execSpy = vi.spyOn(workflowService, 'executeWorkflow').mockResolvedValue({
        code: WORKFLOW_PLAN_UNKNOWN_CODE,
        message: flowPlanUnknownMessage(),
        data: { code: WORKFLOW_PLAN_UNKNOWN, deferred: true },
      });

      await workflowSchedulerService.checkAndExecuteWorkflows();
      await workflowSchedulerService.checkAndExecuteWorkflows();

      expect(execSpy).toHaveBeenCalledTimes(1);
      const storedFlow = JSON.parse(String((await dbA.actions.get('flow-post-claim-unknown'))?.action));
      expect(new Date(storedFlow.schedule.nextRunAt).getTime()).toBeGreaterThan(Date.now());
      expect(storedFlow.schedule.runCount).toBe(1);
      expect(storedFlow.schedule.failureCount).toBe(1);
      expect(storedFlow.schedule.lastError).toBeTruthy();
      expect(storedFlow.schedule.lastClaimId).toBeUndefined();

      execSpy.mockClear();
      await todoSchedulerService.checkAndExecuteTodos();
      await todoSchedulerService.checkAndExecuteTodos();

      expect(execSpy).toHaveBeenCalledTimes(1);
      const storedTodo = await dbA.todos.get('todo-post-claim-unknown');
      expect(storedTodo?.executed).toBe(true);
      expect(storedTodo?.completed).toBe(false);
      expect(storedTodo?.executionError).toBeTruthy();
    });
  });

  describe('startTime and no-interval schedules against the real service', () => {
    it('claims a startTime schedule at the exact startTime instant, advances strictly into the future, and runs once', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      const dbA = getDatabaseForUser(wsA);

      // Exact boundary: now equals startTime (09:00:00.000).
      const exactNine = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      exactNine.setHours(9, 0, 0, 0);
      await seedAction(wsA, 'flow-starttime-exact', {
        customMessage: 'Exact {name}',
        schedule: {
          enabled: true,
          startTime: '09:00',
          intervalHours: 24,
          nextRunAt: exactNine.toISOString(),
        },
      });

      const firstClaim = await workflowSchedulerService.claimWorkflowRun(dbA, 'flow-starttime-exact', exactNine);
      const secondClaim = await workflowSchedulerService.claimWorkflowRun(dbA, 'flow-starttime-exact', exactNine);
      expect(firstClaim.claimed).toBe(true);
      expect(secondClaim.claimed).toBe(false);
      expect(secondClaim.reason).toBe('not-due');

      const claimedExact = JSON.parse(String((await dbA.actions.get('flow-starttime-exact'))?.action));
      expect(new Date(claimedExact.schedule.nextRunAt).getTime()).toBe(exactNine.getTime() + 24 * 60 * 60 * 1000);

      // Full real-service execution for a due startTime schedule.
      await seedAction(wsA, 'flow-starttime-due', {
        customMessage: 'Aligned {name}',
        schedule: {
          enabled: true,
          startTime: '09:00',
          intervalMinutes: 60,
          nextRunAt: new Date(Date.now() - 60_000).toISOString(),
        },
      });

      await workflowSchedulerService.checkAndExecuteWorkflows();
      await workflowSchedulerService.checkAndExecuteWorkflows();

      expect(sentTo).toEqual(['111@c.us']);
      const storedAligned = JSON.parse(String((await dbA.actions.get('flow-starttime-due'))?.action));
      const alignedNext = new Date(storedAligned.schedule.nextRunAt);
      expect(alignedNext.getTime()).toBeGreaterThan(Date.now());
      expect(alignedNext.getMinutes()).toBe(0);
      expect(alignedNext.getSeconds()).toBe(0);
      expect(storedAligned.schedule.runCount).toBe(1);
      expect(storedAligned.schedule.failureCount).toBe(0);
      expect(storedAligned.schedule.lastError).toBeNull();
      expect(storedAligned.schedule.lastClaimId).toBeUndefined();
    });

    it('claims a schedule without an interval once, clears nextRunAt to null, and never runs again', async () => {
      authService._applyAuthenticatedSession(makeSession(1, 10, 'pro'));
      await seedContacts(wsA, [['111@c.us', 'Alice']]);
      const dbA = getDatabaseForUser(wsA);
      const pastDue = new Date(Date.now() - 60_000).toISOString();

      await seedAction(wsA, 'flow-no-interval', {
        customMessage: 'One-shot {name}',
        schedule: {
          enabled: true,
          nextRunAt: pastDue,
        },
      });
      await seedAction(wsA, 'flow-zero-interval', {
        customMessage: 'Zero-interval {name}',
        schedule: {
          enabled: true,
          startTime: '09:00',
          intervalMinutes: 0,
          nextRunAt: pastDue,
        },
      });

      await workflowSchedulerService.checkAndExecuteWorkflows();
      await workflowSchedulerService.checkAndExecuteWorkflows();

      expect(sentTo).toEqual(['111@c.us', '111@c.us']);

      for (const id of ['flow-no-interval', 'flow-zero-interval']) {
        const stored = JSON.parse(String((await dbA.actions.get(id))?.action));
        expect(stored.schedule.nextRunAt).toBeNull();
        expect(stored.schedule.runCount).toBe(1);
        expect(stored.schedule.failureCount).toBe(0);
        expect(stored.schedule.lastError).toBeNull();
        expect(stored.schedule.lastClaimId).toBeUndefined();
      }
    });
  });
});
