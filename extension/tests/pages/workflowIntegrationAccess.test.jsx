// #126: Pro (paid and active trial) gets ordinary Flows from #122, but steps that run an integration
// action stay a Business feature. They follow the Business plugins_webhooks entitlement; which
// actions a person can run is decided by the server.
// All identities, plans, flows, actions and transports are synthetic.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TranslationProvider } from '../../src/hooks/useTranslation';
import { ExtensionPermissionProvider } from '../../src/contexts/ExtensionPermissionContext';
import { defaultExtensionOperations, defaultExtensionPages } from '../../src/config/extensionPermissions';
import Workflows from '../../src/pages/Workflows';
import {
  WORKFLOW_INTEGRATION_DENIED,
  flowBlockedFor,
  flowUsesIntegration,
  getWorkflowAccess,
  resetFlowAccessPrompts,
} from '../../src/pages/Workflows/utils/workflowAccess';
import { SHARED_CONTENT_EVENT } from '../../src/services/appStartupManager';
import { authService } from '../../src/services/authService';
import { websocketService } from '../../src/services/websocketService';
import { translations } from '../../src/i18n/translations';
import { closeAllDatabases, getCurrentDatabase, initializeDatabase } from '../../src/utils/database';
import { workflowService } from '../../src/services/workflowService';
import workflowSchedulerService from '../../src/services/workflowSchedulerService';
import { integrationService } from '../../src/services/integrationService';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import { messageService } from '../../src/services/messageService';
import { customTagService } from '../../src/services/customTagService';
import { APIError } from '../../src/services/apiClient';
import whatsappService from '../../src/services/whatsapp';

// WhatsApp has reported all chats.
vi.mock('../../src/services/chatsKnown', async (original) => ({ ...(await original()), areChatsKnown: () => true, waitForChats: async () => true }));

// --- Permission fixtures (role permissions already intersected with the plan) ---------------
// `features` is the plan snapshot's feature map; null means no snapshot (signed out).
const NO_INTEGRATIONS = { plugins_webhooks: false };
const BUSINESS_FEATURES = { plugins_webhooks: true };
const SIGNED_OUT = null;
const FREE = { plan: 'free', pages: { ...defaultExtensionPages }, operations: { ...defaultExtensionOperations }, features: null };
// #122 delta for paid Pro and an active Pro trial: two pages and four operations, nothing else.
const PRO = {
  plan: 'pro',
  pages: { ...FREE.pages, workflow: true, 'message-forwarding': true, credentials: false, plugins: false },
  features: NO_INTEGRATIONS,
  operations: {
    ...FREE.operations,
    'workflow:create': true,
    'workflow:update': true,
    'workflow:delete': true,
    'message-forwarding:update': true,
    'credentials:update': false,
    'plugins:create': false,
    'plugins:update': false,
    'plugins:delete': false,
  },
};
const PRO_TRIAL = { plan: 'trial', pages: { ...PRO.pages }, operations: { ...PRO.operations }, features: NO_INTEGRATIONS };
const allTrue = (map) => Object.fromEntries(Object.keys(map).map((key) => [key, true]));
const BUSINESS = { plan: 'business', pages: allTrue(FREE.pages), operations: allTrue(FREE.operations), features: BUSINESS_FEATURES };
// Business role: plugins allowed, saved keys page denied.
const BUSINESS_NO_KEYS = {
  plan: 'business',
  pages: { ...BUSINESS.pages, credentials: false },
  operations: { ...BUSINESS.operations, 'credentials:update': false },
  features: BUSINESS_FEATURES,
};
// Business role: saved keys allowed, plugin management denied.
const BUSINESS_KEYS_NO_PLUGINS = {
  plan: 'business',
  pages: { ...BUSINESS.pages, plugins: false },
  operations: { ...BUSINESS.operations, 'plugins:create': false, 'plugins:update': false, 'plugins:delete': false },
  features: BUSINESS_FEATURES,
};
// Business role: Flows only, neither management page.
const BUSINESS_FLOWS_ONLY = {
  plan: 'business',
  pages: { ...BUSINESS.pages, plugins: false, credentials: false },
  operations: { ...BUSINESS_KEYS_NO_PLUGINS.operations, 'credentials:update': false },
  features: BUSINESS_FEATURES,
};
// Management pages without the Business entitlement grant nothing.
const PRO_WITH_PAGES = {
  plan: 'pro',
  pages: { ...PRO.pages, plugins: true, credentials: true },
  operations: { ...PRO.operations, 'credentials:update': true },
  features: NO_INTEGRATIONS,
  snapshotPages: { ...PRO.pages, plugins: true, credentials: true },
  snapshotOperations: { ...PRO.operations, 'credentials:update': true },
};

const SYNTHETIC_TENANT_ID = 10;
const buildPlanSnapshot = (permissions) => {
  const plan = permissions.plan || 'free';
  const isFree = plan === 'free';
  const isBusiness = plan === 'business';
  const isTrial = plan === 'trial';
  const basePages = isBusiness ? BUSINESS.pages : isFree ? FREE.pages : PRO.pages;
  const baseOperations = isBusiness ? BUSINESS.operations : isFree ? FREE.operations : PRO.operations;
  return {
    tenantId: SYNTHETIC_TENANT_ID,
    planCode: isFree ? 'free' : isBusiness ? 'business' : 'pro',
    effectivePlanCode: isFree ? 'free' : isBusiness ? 'business' : 'pro',
    planName: isBusiness ? 'Business' : isFree ? 'Free' : 'Pro',
    status: isTrial ? 'trialing' : isFree ? 'expired' : 'active',
    billingInterval: 'month',
    seatLimit: isBusiness ? 3 : 1,
    seatsUsed: 1,
    aiCreditsLimit: isBusiness ? 10000 : isFree ? 50 : 2000,
    aiCreditsUsed: 0,
    aiCreditsRemaining: isBusiness ? 10000 : isFree ? 50 : 2000,
    storageLimitMb: isBusiness ? 10240 : isFree ? 100 : 2048,
    periodKey: '2026-12',
    trialEndsAt: isTrial
      ? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
      : isFree
        ? '2026-12-01T00:00:00Z'
        : null,
    cancelAtPeriodEnd: false,
    hasStripeCustomer: !isFree && !isTrial,
    features: isBusiness ? BUSINESS_FEATURES : NO_INTEGRATIONS,
    pages: { ...(permissions.snapshotPages || basePages) },
    operations: { ...(permissions.snapshotOperations || baseOperations) },
  };
};

const setPlan = (permissions) => {
  if (!permissions) {
    authService.logout();
    return;
  }
  authService._applyAuthenticatedSession({
    user: {
      id: 1,
      externalId: '1@c.us',
      email: 'user1@example.com',
      displayName: 'Synthetic user',
      phone: '650000001',
      locale: 'en',
      role: 'member',
    },
    tenant: { id: SYNTHETIC_TENANT_ID, code: 'tenant-10', name: 'Synthetic workspace' },
    token: 'synthetic-jwt-token',
    refreshToken: 'synthetic-refresh-token',
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    permissions: {
      pages: { ...permissions.pages },
      operations: { ...permissions.operations },
    },
    subscription: buildPlanSnapshot(permissions),
  });
};
const publish = (permissions) => act(() => setPlan(permissions));

// --- Synthetic flows -------------------------------------------------------------------------
const integrationFlow = {
  id: 'flow-integration',
  name: 'Synthetic CRM push',
  label: 'frontend',
  description: '',
  isDefault: false,
  priority: 3,
  action: JSON.stringify({ actionId: 'act-1', contextCount: 5 }),
};
const messageFlow = {
  id: 'flow-message',
  name: 'Synthetic birthday note',
  label: 'frontend',
  description: '',
  isDefault: false,
  priority: 2,
  action: JSON.stringify({ customMessage: 'Happy birthday', contactFilters: { birthdayFilter: 'today' } }),
};
const graph = (nodes) => ({
  version: 1,
  nodes: [{ id: 'start', type: 'start', data: {} }, ...nodes, { id: 'end', type: 'end', data: {} }],
  edges: [nodes, { id: 'end' }].flat().reduce((edges, node, index, list) => {
    const source = index === 0 ? 'start' : list[index - 1].id;
    return [...edges, { id: `e${index}`, source, target: node.id }];
  }, []),
});
const graphMessageThenIntegration = {
  id: 'flow-graph-mixed',
  name: 'Synthetic mixed chart',
  label: 'frontend',
  isDefault: false,
  action: JSON.stringify({
    workflowGraph: graph([
      { id: 'm1', type: 'message', data: { customMessage: 'Hi' } },
      { id: 'w1', type: 'webhook', data: { actionId: 'act-1' } },
    ]),
  }),
};
const graphMessageThenLinked = {
  id: 'flow-graph-linked',
  name: 'Synthetic linked chart',
  label: 'frontend',
  isDefault: false,
  action: JSON.stringify({
    workflowGraph: graph([
      { id: 'm1', type: 'message', data: { customMessage: 'Hi' } },
      { id: 'l1', type: 'workflow', data: { workflowId: 'flow-integration' } },
    ]),
  }),
};
const graphMessageOnly = {
  id: 'flow-graph-message',
  name: 'Synthetic message chart',
  label: 'frontend',
  isDefault: false,
  action: JSON.stringify({
    workflowGraph: graph([
      { id: 'm1', type: 'message', data: { customMessage: 'Hi' } },
      { id: 'c1', type: 'confirm', data: { title: 'Continue?' } },
      { id: 'm2', type: 'message', data: { customMessage: 'Bye' } },
    ]),
  }),
};
const FLOWS = Object.fromEntries([integrationFlow, messageFlow, graphMessageThenIntegration, graphMessageThenLinked, graphMessageOnly].map((flow) => [flow.id, flow]));

const ACTIONS = [
  { id: 'act-1', name: 'Find order', scope: 'team', editable: false, connectionId: 'con-1', kind: 'read', inputs: ['contact.phone', 'chat.messages'] },
  { id: 'act-2', name: 'Add note', scope: 'personal', editable: true, connectionId: 'con-2', kind: 'write', inputs: [] },
];
let listActions;
let runAction;
let sendMessage;

beforeEach(() => {
  localStorage.clear();
  resetFlowAccessPrompts();
  vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined);
  vi.spyOn(websocketService, 'disconnect').mockImplementation(() => {});
  listActions = vi.spyOn(integrationService, 'listActions').mockResolvedValue(ACTIONS);
  runAction = vi.spyOn(integrationService, 'runAction').mockResolvedValue({ runId: 'run-1', output: { status: 'shipped' }, durationMs: 1 });
  sendMessage = vi.spyOn(workflowService, 'executeMessageAction').mockResolvedValue({ code: 0, message: 'sent', data: null });
  vi.spyOn(whatsappService, 'getCurrentUser').mockResolvedValue(null);
  vi.spyOn(hybridDataProvider.actions, 'get').mockImplementation(async (id) => FLOWS[id] || null);
});

afterEach(() => {
  publish(SIGNED_OUT);
  authService.cleanup();
  resetFlowAccessPrompts();
  vi.restoreAllMocks();
  localStorage.clear();
});

const accessOf = (p) => getWorkflowAccess(p.pages, p.features);
const NONE = { integrations: false };

describe('workflow access helper', () => {
  it('grants integration steps from the Business entitlement, whatever the management pages allow', () => {
    for (const permissions of [PRO, PRO_TRIAL, FREE, PRO_WITH_PAGES]) expect(accessOf(permissions)).toEqual(NONE);
    for (const permissions of [BUSINESS, BUSINESS_NO_KEYS, BUSINESS_KEYS_NO_PLUGINS, BUSINESS_FLOWS_ONLY]) {
      expect(accessOf(permissions)).toEqual({ integrations: true });
    }
  });

  it('fails closed for unknown plans, missing workflow access and non-boolean values', () => {
    expect(getWorkflowAccess(BUSINESS.pages, null)).toEqual(NONE);
    expect(getWorkflowAccess(BUSINESS.pages, {})).toEqual(NONE);
    expect(getWorkflowAccess(BUSINESS.pages, { plugins_webhooks: 'true' })).toEqual(NONE);
    expect(getWorkflowAccess({ ...BUSINESS.pages, workflow: false }, BUSINESS_FEATURES)).toEqual(NONE);
    expect(getWorkflowAccess(undefined, undefined)).toEqual(NONE);
    expect(flowBlockedFor(undefined, integrationFlow)).toBe(true);
    expect(flowBlockedFor(accessOf(PRO), messageFlow)).toBe(false);
    expect(flowBlockedFor(accessOf(BUSINESS_FLOWS_ONLY), integrationFlow)).toBe(false);
  });

  it('classifies flows the way they run', () => {
    expect(flowUsesIntegration(integrationFlow)).toBe(true);
    expect(flowUsesIntegration({ ...integrationFlow, action: '' })).toBe(true);
    expect(flowUsesIntegration(messageFlow)).toBe(false);
    expect(flowUsesIntegration({ ...messageFlow, action: JSON.parse(messageFlow.action) })).toBe(false);
    expect(flowUsesIntegration(graphMessageThenIntegration)).toBe(true);
    expect(flowUsesIntegration(graphMessageOnly)).toBe(false);
    expect(flowUsesIntegration({ ...integrationFlow, isDefault: true })).toBe(false);
  });
});

describe('flow execution boundary', () => {
  it.each([
    ['paid Pro', PRO, WORKFLOW_INTEGRATION_DENIED],
    ['Pro trial', PRO_TRIAL, WORKFLOW_INTEGRATION_DENIED],
    ['Free after expiry', FREE, translations.en.flowPlanUpgradeRequired],
    ['Pro with management pages but no entitlement', PRO_WITH_PAGES, WORKFLOW_INTEGRATION_DENIED],
  ])('%s: a saved integration flow is refused with no request', async (_label, permissions, expectedMessage) => {
    publish(permissions);
    const result = await workflowService.executeWorkflow('flow-integration', { chatId: '' });
    expect(result.code).toBe(-1);
    expect(result.message).toBe(expectedMessage);
    expect(listActions).not.toHaveBeenCalled();
    expect(runAction).not.toHaveBeenCalled();
  });

  it.each([
    ['everything', BUSINESS],
    ['Flows only', BUSINESS_FLOWS_ONLY],
  ])('Business role (%s): runs the action with the values it asks for and returns its answer', async (_label, permissions) => {
    publish(permissions);
    const result = await workflowService.executeWorkflow('flow-integration', {
      chatId: '6580001111@c.us',
      contextMessages: [{ id: 'm1', body: 'Where is it?', fromMe: false, timestamp: 1766534400000 }],
    });
    expect(result).toMatchObject({ code: 0, data: { status: 'shipped' } });
    expect(runAction).toHaveBeenCalledExactlyOnceWith('act-1', {
      contact: { phone: '6580001111' },
      chat: { messages: [{ fromMe: false, at: 1766534400000, text: 'Where is it?' }] },
    });
  });

  it('a failed action stops the flow before the next step and says why', async () => {
    publish(BUSINESS);
    const chart = { id: 'flow-graph-first', name: 'Look up, then send', label: 'frontend', isDefault: false, action: JSON.stringify({ workflowGraph: graph([
      { id: 'w1', type: 'webhook', data: { actionId: 'act-1' } },
      { id: 'm1', type: 'message', data: { customMessage: 'Hi' } },
    ]) }) };
    hybridDataProvider.actions.get.mockResolvedValue(chart);
    runAction.mockRejectedValue(new APIError('server text', 502, 'INTEGRATION_RUN_FAILED', { type: 'auth_failed' }, false));
    const result = await workflowService.executeWorkflow(chart.id, { chatId: '', autoConfirm: true });
    expect(result.code).toBe(-1);
    expect(result.message).toBe(translations.en.cnRun_auth_failed);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it.each([
    ['INTEGRATION_STOPPING', 503, 'cnErrStoppingFlow'],
    ['NUMBER_NOT_CONFIRMED', 0, 'cnErrNumberFlow'],
  ])('an action that did not run does not ask to repeat the steps before it (%s)', async (code, status, text) => {
    publish(BUSINESS);
    runAction.mockRejectedValue(new APIError('server text', status, code, null, false));
    const result = await workflowService.executeWorkflow('flow-graph-mixed', { chatId: '', autoConfirm: true });
    expect(result.message).toBe(translations.en[text]);
    expect(sendMessage).toHaveBeenCalledOnce();
    expect(runAction).toHaveBeenCalledOnce();
  });

  it('an action that is gone or not chosen fails the flow', async () => {
    publish(BUSINESS);
    listActions.mockResolvedValue([]);
    expect((await workflowService.executeWorkflow('flow-integration', { chatId: '' })).message).toBe(translations.en.cnErrNotFound);
    hybridDataProvider.actions.get.mockResolvedValue({ ...integrationFlow, action: '{}' });
    expect((await workflowService.executeWorkflow('flow-integration', { chatId: '' })).message).toBe(translations.en.fpNeedAction);
    expect(runAction).not.toHaveBeenCalled();
  });

  it('Pro: a chart with an integration step is refused before its message step runs', async () => {
    publish(PRO);
    const result = await workflowService.executeWorkflow('flow-graph-mixed', { chatId: '', autoConfirm: true });
    expect(result.message).toBe(WORKFLOW_INTEGRATION_DENIED);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(runAction).not.toHaveBeenCalled();
  });

  it('Pro: a chart linking to an integration flow is refused before anything runs', async () => {
    publish(PRO_TRIAL);
    const result = await workflowService.executeWorkflow('flow-graph-linked', { chatId: '', autoConfirm: true });
    expect(result.message).toBe(WORKFLOW_INTEGRATION_DENIED);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(runAction).not.toHaveBeenCalled();
  });

  it('Pro: ordinary message flows and message charts still run', async () => {
    publish(PRO);
    expect((await workflowService.executeWorkflow('flow-message', { chatId: '' })).code).toBe(0);
    expect((await workflowService.executeWorkflow('flow-graph-message', { chatId: '', autoConfirm: true })).code).toBe(0);
    expect(sendMessage).toHaveBeenCalledTimes(3);
    expect(runAction).not.toHaveBeenCalled();
  });

  it('Business: a chart that links to an integration flow runs both', async () => {
    publish(BUSINESS);
    expect((await workflowService.executeWorkflow('flow-graph-linked', { chatId: '', autoConfirm: true })).code).toBe(0);
    expect(runAction).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('rechecks before the integration step when access is lost during a run', async () => {
    publish(BUSINESS);
    sendMessage.mockImplementation(async () => {
      window.dispatchEvent(new CustomEvent('auth:permissions-updated', { detail: { ...PRO, pages: { ...PRO.pages, workflow: false } } }));
      return { code: 0, message: 'sent', data: null };
    });
    const result = await workflowService.executeWorkflow('flow-graph-mixed', { chatId: '', autoConfirm: true });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(result.code).toBe(-1);
    expect(result.message).toBe(WORKFLOW_INTEGRATION_DENIED);
    expect(runAction).not.toHaveBeenCalled();
  });

  it('sign-out stops scheduled integration flows and records the refusal as a failed run', async () => {
    publish(BUSINESS);
    publish(SIGNED_OUT);
    const scheduled = { ...integrationFlow, action: JSON.stringify({ ...JSON.parse(integrationFlow.action), schedule: { enabled: true, intervalMinutes: 5, nextRunAt: new Date(Date.now() - 60_000).toISOString() } }) };
    FLOWS[scheduled.id] = scheduled;
    // The scheduler claims the due time in the local database before it does anything else.
    await initializeDatabase('integration-access-schedule', { skipDefaults: true });
    await getCurrentDatabase().actions.put(scheduled);
    const update = vi.spyOn(hybridDataProvider.actions, 'update').mockResolvedValue(undefined);
    try {
      await workflowSchedulerService.executeWorkflow(scheduled);
    } finally {
      FLOWS[integrationFlow.id] = integrationFlow;
      await closeAllDatabases();
    }
    expect(runAction).not.toHaveBeenCalled();
    const { schedule } = JSON.parse(update.mock.calls[0][1].action);
    expect(schedule.failureCount).toBe(1);
    expect(schedule.lastError).toBe(translations.en.authRequiredFlows);
  });
});

// --- Flows page --------------------------------------------------------------------------
const renderFlows = (permissions, flows = [messageFlow]) => {
  setPlan(permissions);
  vi.spyOn(hybridDataProvider.actions, 'list').mockResolvedValue(flows);
  vi.spyOn(hybridDataProvider.actions, 'create').mockImplementation(async (payload) => ({ ...payload, id: 'flow-new' }));
  vi.spyOn(messageService, 'list').mockResolvedValue([]);
  vi.spyOn(whatsappService, 'request').mockResolvedValue([]);
  vi.spyOn(whatsappService, 'sendToContent').mockImplementation(() => {});
  vi.spyOn(customTagService, 'migrateFromSettings').mockResolvedValue(undefined);
  vi.spyOn(customTagService, 'list').mockResolvedValue([]);
  vi.spyOn(workflowSchedulerService, 'refreshCache').mockResolvedValue(undefined);
  const tree = (perms) => (
    <TranslationProvider>
      <ExtensionPermissionProvider pagePermissions={perms.pages} operationPermissions={perms.operations}>
        <Workflows />
      </ExtensionPermissionProvider>
    </TranslationProvider>
  );
  const view = render(tree(permissions));
  return {
    ...view,
    rerenderWith: (perms) => {
      act(() => setPlan(perms));
      view.rerender(tree(perms));
    },
  };
};

// The translation provider settles its language right after mount, which reloads the list once.
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

describe('Flows page boundary', () => {
  it.each([['paid Pro', PRO], ['Pro trial', PRO_TRIAL]])('%s: never asks for actions and starts new flows as messages', async (_label, permissions) => {
    renderFlows(permissions);
    await screen.findByText('Synthetic birthday note');
    await settle();
    fireEvent.click(await screen.findByRole('button', { name: 'New flow' }));
    expect(await screen.findByLabelText('Write my own')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Send to your system/ })).toBeNull();

    fireEvent.change(screen.getByPlaceholderText('For example: Look up order'), { target: { value: 'Synthetic note' } });
    fireEvent.change(screen.getByLabelText('Write my own'), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(hybridDataProvider.actions.create).toHaveBeenCalledTimes(1));
    const saved = hybridDataProvider.actions.create.mock.calls[0][0];
    expect(saved.actionType).toBe('message');
    expect(saved.action).not.toHaveProperty('actionId');
    expect(listActions).not.toHaveBeenCalled();
  });

  it('Pro: an existing integration flow is kept read-only and can be deleted', async () => {
    renderFlows(PRO, [integrationFlow, messageFlow]);
    fireEvent.click(await screen.findByText('Synthetic CRM push'));
    expect(await screen.findByRole('note')).toHaveTextContent('needs WAPro Business');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('Pro: the flow chart offers no integration step and locks saved charts that have one', async () => {
    renderFlows(PRO, [graphMessageThenIntegration, messageFlow]);
    fireEvent.click(await screen.findByRole('radio', { name: 'Flow chart' }));
    const palette = (await screen.findByText('Node Library')).closest('.rounded-2xl');
    expect(within(palette).getByText('Send Message')).toBeInTheDocument();
    expect(within(palette).queryByText('Integration action')).toBeNull();
    expect(screen.getByRole('note')).toHaveTextContent('needs WAPro Business');
    // The saved chart is shown read-only: Save stays disabled.
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it.each([['everything', BUSINESS], ['Flows only', BUSINESS_FLOWS_ONLY]])('Business role (%s): a flow chooses an action and stores only its id', async (_label, permissions) => {
    renderFlows(permissions, [integrationFlow]);
    expect(await screen.findByText(/Find order/)).toBeInTheDocument();
    await settle();
    fireEvent.click(await screen.findByRole('button', { name: 'New flow' }));
    expect(await screen.findByRole('radio', { name: /Send to your system/ })).toBeChecked();
    fireEvent.change(screen.getByPlaceholderText('For example: Look up order'), { target: { value: 'Synthetic push' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose an action');

    const picker = screen.getByLabelText('Action');
    fireEvent.change(picker, { target: { value: 'act-2' } });
    expect(screen.getByText('Sends nothing from the chat.')).toBeInTheDocument();
    expect(screen.queryByLabelText(translations.en.fpContext)).toBeNull();
    fireEvent.change(picker, { target: { value: 'act-1' } });
    expect(screen.getByText('Sends: phone number, recent messages of the chat')).toBeInTheDocument();
    expect(screen.getByLabelText(translations.en.fpContext)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(hybridDataProvider.actions.create).toHaveBeenCalledTimes(1));
    const { action } = hybridDataProvider.actions.create.mock.calls[0][0];
    expect(action).toEqual({ actionId: 'act-1', contextCount: 5 });
  });

  it('Business: the flow chart offers the integration step', async () => {
    renderFlows(BUSINESS_NO_KEYS, [graphMessageThenIntegration]);
    fireEvent.click(await screen.findByRole('radio', { name: 'Flow chart' }));
    const palette = (await screen.findByText('Node Library')).closest('.rounded-2xl');
    expect(within(palette).getByText('Integration action')).toBeInTheDocument();
  });

  it('a chosen action that is gone is kept and pointed out', async () => {
    listActions.mockResolvedValue([ACTIONS[1]]);
    renderFlows(BUSINESS, [integrationFlow]);
    fireEvent.click(await screen.findByText('Synthetic CRM push'));
    expect(await screen.findByText(translations.en.cnActionMissing)).toBeInTheDocument();
    expect(screen.getByLabelText('Action')).toHaveValue('act-1');
  });

  it('downgrade while open locks the open integration flow', async () => {
    const view = renderFlows(BUSINESS, [integrationFlow]);
    fireEvent.click(await screen.findByText('Synthetic CRM push'));
    expect(await screen.findByRole('button', { name: 'Save' })).toBeInTheDocument();
    view.rerenderWith(PRO);
    expect(await screen.findByRole('note')).toHaveTextContent('needs WAPro Business');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});

describe('a scheduled flow that runs while it is open', () => {
  const at = (nextRunAt, workflowGraph) => JSON.stringify({ customMessage: 'Hi', ...(workflowGraph && { workflowGraph }), schedule: { enabled: true, intervalDays: 1, startTime: '09:00', nextRunAt } });
  const before = '2020-01-06T09:00:00.000Z';
  const after = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const saved = () => { const { action } = hybridDataProvider.actions.update.mock.calls[0][1]; return (typeof action === 'string' ? JSON.parse(action) : action).schedule; };

  it('keeps its new time when it is saved in the editor', async () => {
    renderFlows(PRO, [{ ...messageFlow, action: at(before) }]);
    vi.spyOn(hybridDataProvider.actions, 'update').mockResolvedValue({});
    fireEvent.click(await screen.findByText('Synthetic birthday note'));
    hybridDataProvider.actions.get.mockResolvedValue({ ...messageFlow, action: at(after) });
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(hybridDataProvider.actions.update).toHaveBeenCalled());
    expect(saved().nextRunAt).toBe(after);
  });

  it('is saved once on a double click, and not at all when it cannot be read', async () => {
    renderFlows(PRO, [{ ...messageFlow, action: at(before) }]);
    vi.spyOn(hybridDataProvider.actions, 'update').mockResolvedValue({});
    fireEvent.click(await screen.findByText('Synthetic birthday note'));
    hybridDataProvider.actions.get.mockRejectedValueOnce(new Error('Closed'));
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText(translations.en.failedToUpdateWorkflow)).toBeInTheDocument();
    expect(hybridDataProvider.actions.update).not.toHaveBeenCalled();

    const save = await screen.findByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(hybridDataProvider.actions.update).toHaveBeenCalled());
    await settle();
    expect(hybridDataProvider.actions.update).toHaveBeenCalledTimes(1);
  });

  it('keeps its new time when its flow chart is saved', async () => {
    const { workflowGraph } = JSON.parse(FLOWS['flow-graph-message'].action);
    const flow = { ...FLOWS['flow-graph-message'], action: at(before, workflowGraph) };
    renderFlows(PRO, [flow]);
    vi.spyOn(hybridDataProvider.actions, 'update').mockResolvedValue({});
    await settle();
    fireEvent.click(await screen.findByRole('radio', { name: 'Flow chart' }));
    hybridDataProvider.actions.get.mockResolvedValue({ ...flow, action: at(after, workflowGraph) });
    const save = await screen.findByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(hybridDataProvider.actions.update).toHaveBeenCalled());
    expect(saved().nextRunAt).toBe(after);
  });
});

describe('shared content that arrives while the page is open', () => {
  it('is listed without closing the designer or losing what is typed in it', async () => {
    renderFlows(BUSINESS, []);
    await settle();
    fireEvent.click(await screen.findByRole('radio', { name: 'Flow chart' }));
    fireEvent.click(screen.getByRole('button', { name: translations.en.addWorkflow }));
    fireEvent.change(screen.getByPlaceholderText(translations.en.workflowNamePlaceholder), { target: { value: 'Not saved yet' } });

    let answer;
    const calls = hybridDataProvider.actions.list.mock.calls.length;
    hybridDataProvider.actions.list.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    act(() => { window.dispatchEvent(new CustomEvent(SHARED_CONTENT_EVENT, { detail: { changed: true } })); });
    expect(hybridDataProvider.actions.list.mock.calls.length).toBe(calls + 1);
    expect(screen.getByDisplayValue('Not saved yet')).toBeInTheDocument();
    await act(async () => answer([messageFlow]));
    expect(screen.getByDisplayValue('Not saved yet')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'List' }));
    expect(await screen.findByText('Synthetic birthday note')).toBeInTheDocument();
  });
});
