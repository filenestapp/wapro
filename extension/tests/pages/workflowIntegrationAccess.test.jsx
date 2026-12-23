// #126: Pro (paid and active trial) gets ordinary Flows from #122, but web address steps and
// saved keys stay Business integrations. Plain web address steps follow the Business
// plugins_webhooks entitlement; saved keys and tokens also need the credentials page.
// All identities, plans, flows, keys and transports are synthetic.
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
  flowIntegrationNeeds,
  flowUsesIntegration,
  getWorkflowAccess,
  resetFlowAccessPrompts,
} from '../../src/pages/Workflows/utils/workflowAccess';
import { authService } from '../../src/services/authService';
import { websocketService } from '../../src/services/websocketService';
import { translations } from '../../src/i18n/translations';
import { closeAllDatabases, getCurrentDatabase, initializeDatabase } from '../../src/utils/database';
import { workflowService } from '../../src/services/workflowService';
import workflowSchedulerService from '../../src/services/workflowSchedulerService';
import { webhookService } from '../../src/services/webhookService';
import { credentialService } from '../../src/services/credentialService';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import { messageService } from '../../src/services/messageService';
import { customTagService } from '../../src/services/customTagService';
import { APIError, apiClient } from '../../src/services/apiClient';
import whatsappService from '../../src/services/whatsapp';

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
// A Business role that may use keys but not add new ones.
const BUSINESS_READ_KEYS = { plan: 'business', pages: { ...BUSINESS.pages }, operations: { ...BUSINESS.operations, 'credentials:update': false }, features: BUSINESS_FEATURES };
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
const webhookFlow = {
  id: 'flow-webhook',
  name: 'Synthetic CRM push',
  label: 'frontend',
  description: '',
  isDefault: false,
  priority: 3,
  action: JSON.stringify({ webhookUrl: 'https://crm.invalid/hook', method: 'POST', credentialId: 'cred-1', token: 'synthetic-token-value' }),
};
const plainWebhookFlow = {
  id: 'flow-plain-webhook',
  name: 'Synthetic plain push',
  label: 'frontend',
  description: '',
  isDefault: false,
  priority: 1,
  action: JSON.stringify({ webhookUrl: 'https://plain.invalid/hook', method: 'POST' }),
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
const graphMessageThenWebhook = {
  id: 'flow-graph-mixed',
  name: 'Synthetic mixed chart',
  label: 'frontend',
  isDefault: false,
  action: JSON.stringify({
    workflowGraph: graph([
      { id: 'm1', type: 'message', data: { customMessage: 'Hi' } },
      { id: 'w1', type: 'webhook', data: { webhookUrl: 'https://crm.invalid/hook', credentialId: 'cred-1' } },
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
      { id: 'l1', type: 'workflow', data: { workflowId: 'flow-webhook' } },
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
const FLOWS = Object.fromEntries([webhookFlow, plainWebhookFlow, messageFlow, graphMessageThenWebhook, graphMessageThenLinked, graphMessageOnly].map((flow) => [flow.id, flow]));

let callWebhook;
let getCredentialAuth;
let getAllCredentials;
let addCredential;
let sendMessage;

beforeEach(() => {
  localStorage.clear();
  resetFlowAccessPrompts();
  vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined);
  vi.spyOn(websocketService, 'disconnect').mockImplementation(() => {});
  callWebhook = vi.spyOn(webhookService, 'callWebhook').mockResolvedValue({ code: 0, message: 'ok', data: null });
  getCredentialAuth = vi.spyOn(credentialService, 'getCredentialAuth').mockResolvedValue({ headers: {} });
  getAllCredentials = vi.spyOn(credentialService, 'getAllCredentials').mockResolvedValue([{ id: 'cred-1', name: 'Synthetic key' }]);
  addCredential = vi.spyOn(credentialService, 'addCredential').mockResolvedValue({ id: 'cred-2', name: 'New synthetic key' });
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

const accessOf = (p) => getWorkflowAccess(p.pages, p.operations, p.features);
const NONE = { integrations: false, webhooks: false, readCredentials: false, createCredentials: false };

describe('workflow access helper', () => {
  it('grants web address steps from the Business entitlement and keys from the credentials page', () => {
    expect(accessOf(PRO)).toEqual(NONE);
    expect(accessOf(PRO_TRIAL)).toEqual(NONE);
    expect(accessOf(FREE)).toEqual(NONE);
    expect(accessOf(PRO_WITH_PAGES)).toEqual(NONE);
    expect(accessOf(BUSINESS)).toEqual({ integrations: true, webhooks: true, readCredentials: true, createCredentials: true });
    expect(accessOf(BUSINESS_READ_KEYS)).toEqual({ integrations: true, webhooks: true, readCredentials: true, createCredentials: false });
    expect(accessOf(BUSINESS_NO_KEYS)).toEqual({ integrations: true, webhooks: true, readCredentials: false, createCredentials: false });
    expect(accessOf(BUSINESS_KEYS_NO_PLUGINS)).toEqual({ integrations: true, webhooks: true, readCredentials: true, createCredentials: true });
    expect(accessOf(BUSINESS_FLOWS_ONLY)).toEqual({ integrations: true, webhooks: true, readCredentials: false, createCredentials: false });
  });

  it('fails closed for unknown plans, missing workflow access and non-boolean values', () => {
    expect(getWorkflowAccess(BUSINESS.pages, BUSINESS.operations, null)).toEqual(NONE);
    expect(getWorkflowAccess(BUSINESS.pages, BUSINESS.operations, {})).toEqual(NONE);
    expect(getWorkflowAccess(BUSINESS.pages, BUSINESS.operations, { plugins_webhooks: 'true' })).toEqual(NONE);
    expect(getWorkflowAccess({ ...BUSINESS.pages, workflow: false }, BUSINESS.operations, BUSINESS_FEATURES)).toEqual(NONE);
    expect(getWorkflowAccess(undefined, undefined, undefined)).toEqual(NONE);
  });

  it('separates plain web address steps from keys and tokens', () => {
    expect(flowIntegrationNeeds(plainWebhookFlow)).toEqual({ webhooks: true, credentials: false });
    expect(flowIntegrationNeeds(webhookFlow)).toEqual({ webhooks: true, credentials: true });
    expect(flowIntegrationNeeds({ ...plainWebhookFlow, action: JSON.stringify({ webhookUrl: 'https://plain.invalid', token: 't' }) })).toEqual({ webhooks: true, credentials: true });
    expect(flowIntegrationNeeds(graphMessageThenWebhook)).toEqual({ webhooks: true, credentials: true });
    expect(flowIntegrationNeeds(messageFlow)).toEqual({ webhooks: false, credentials: false });
    expect(flowBlockedFor(accessOf(BUSINESS_NO_KEYS), plainWebhookFlow)).toBe(false);
    expect(flowBlockedFor(accessOf(BUSINESS_NO_KEYS), webhookFlow)).toBe(true);
    expect(flowBlockedFor(accessOf(BUSINESS_KEYS_NO_PLUGINS), webhookFlow)).toBe(false);
    expect(flowBlockedFor(accessOf(PRO_WITH_PAGES), plainWebhookFlow)).toBe(true);
    expect(flowBlockedFor(accessOf(PRO), messageFlow)).toBe(false);
  });

  it('classifies flows the way they run', () => {
    expect(flowUsesIntegration(webhookFlow)).toBe(true);
    expect(flowUsesIntegration({ ...webhookFlow, action: '' })).toBe(true);
    expect(flowUsesIntegration(messageFlow)).toBe(false);
    expect(flowUsesIntegration({ ...messageFlow, action: JSON.parse(messageFlow.action) })).toBe(false);
    expect(flowUsesIntegration(graphMessageThenWebhook)).toBe(true);
    expect(flowUsesIntegration(graphMessageOnly)).toBe(false);
    expect(flowUsesIntegration({ ...webhookFlow, isDefault: true })).toBe(false);
  });
});

describe('flow execution boundary', () => {
  it.each([
    ['paid Pro', PRO, WORKFLOW_INTEGRATION_DENIED],
    ['Pro trial', PRO_TRIAL, WORKFLOW_INTEGRATION_DENIED],
    ['Free after expiry', FREE, translations.en.flowPlanUpgradeRequired],
    ['Pro with management pages but no entitlement', PRO_WITH_PAGES, WORKFLOW_INTEGRATION_DENIED],
    ['Business role without keys (flow has a saved key)', BUSINESS_NO_KEYS, WORKFLOW_INTEGRATION_DENIED],
    ['Business Flows-only role (flow has a saved key)', BUSINESS_FLOWS_ONLY, WORKFLOW_INTEGRATION_DENIED],
  ])('%s: a saved web address flow with a key is refused with no request and no key read', async (_label, permissions, expectedMessage) => {
    publish(permissions);
    const result = await workflowService.executeWorkflow('flow-webhook', { chatId: '' });
    expect(result.code).toBe(-1);
    expect(result.message).toBe(expectedMessage);
    expect(callWebhook).not.toHaveBeenCalled();
    expect(getCredentialAuth).not.toHaveBeenCalled();
    expect(getAllCredentials).not.toHaveBeenCalled();
  });

  it.each([
    ['paid Pro', PRO, WORKFLOW_INTEGRATION_DENIED],
    ['Pro trial', PRO_TRIAL, WORKFLOW_INTEGRATION_DENIED],
    ['Free after expiry', FREE, translations.en.flowPlanUpgradeRequired],
    ['Pro with management pages but no entitlement', PRO_WITH_PAGES, WORKFLOW_INTEGRATION_DENIED],
  ])('%s: a plain web address flow is refused too', async (_label, permissions, expectedMessage) => {
    publish(permissions);
    const result = await workflowService.executeWorkflow('flow-plain-webhook', { chatId: '' });
    expect(result.code).toBe(-1);
    expect(result.message).toBe(expectedMessage);
    expect(callWebhook).not.toHaveBeenCalled();
  });

  it.each([
    ['plugins allowed, keys denied', BUSINESS_NO_KEYS],
    ['keys allowed, plugins denied', BUSINESS_KEYS_NO_PLUGINS],
    ['Flows only', BUSINESS_FLOWS_ONLY],
  ])('Business role (%s): a plain web address flow runs without any key access', async (_label, permissions) => {
    publish(permissions);
    expect((await workflowService.executeWorkflow('flow-plain-webhook', { chatId: '' })).code).toBe(0);
    expect(callWebhook).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://plain.invalid/hook', credentialId: '', token: '' }));
    expect(getCredentialAuth).not.toHaveBeenCalled();
    expect(getAllCredentials).not.toHaveBeenCalled();
  });

  it.each([
    ['over WebSocket', (request) => request.mockResolvedValue({ code: 502, message: 'Target server returned status 500', data: { upstreamStatus: 500 } })],
    ['over HTTP', (request) => request.mockRejectedValue(new APIError('Target server returned status 500', 502, 502, undefined, false))],
  ])('a failed external system makes the flow fail (%s)', async (_label, answer) => {
    publish(BUSINESS_KEYS_NO_PLUGINS);
    callWebhook.mockRestore();
    const request = vi.spyOn(apiClient, 'request');
    answer(request);
    const result = await workflowService.executeWorkflow('flow-plain-webhook', { chatId: '' });
    expect(request).toHaveBeenCalledWith('/proxy', expect.anything());
    expect(result.code).not.toBe(0);
  });

  it('a web address flow runs without the current user when the page refuses it', async () => {
    publish(BUSINESS_KEYS_NO_PLUGINS);
    vi.spyOn(whatsappService, 'getCurrentUser').mockRejectedValue(new Error('no page'));
    expect((await workflowService.executeWorkflow('flow-plain-webhook', { chatId: '' })).code).toBe(0);
    expect(callWebhook).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ currentUser: null }) }));
  });

  it('Business role with keys but no plugin management keeps keyed web address flows', async () => {
    publish(BUSINESS_KEYS_NO_PLUGINS);
    expect((await workflowService.executeWorkflow('flow-webhook', { chatId: '' })).code).toBe(0);
    expect(callWebhook).toHaveBeenCalledWith(expect.objectContaining({ credentialId: 'cred-1' }));
  });

  it('Pro: a chart with a web address step is refused before its message step runs', async () => {
    publish(PRO);
    const result = await workflowService.executeWorkflow('flow-graph-mixed', { chatId: '', autoConfirm: true });
    expect(result.message).toBe(WORKFLOW_INTEGRATION_DENIED);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(callWebhook).not.toHaveBeenCalled();
  });

  it('Pro: a chart linking to a web address flow is refused before anything runs', async () => {
    publish(PRO_TRIAL);
    const result = await workflowService.executeWorkflow('flow-graph-linked', { chatId: '', autoConfirm: true });
    expect(result.message).toBe(WORKFLOW_INTEGRATION_DENIED);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(callWebhook).not.toHaveBeenCalled();
  });

  it('Pro: ordinary message flows and message charts still run', async () => {
    publish(PRO);
    expect((await workflowService.executeWorkflow('flow-message', { chatId: '' })).code).toBe(0);
    expect((await workflowService.executeWorkflow('flow-graph-message', { chatId: '', autoConfirm: true })).code).toBe(0);
    expect(sendMessage).toHaveBeenCalledTimes(3);
    expect(callWebhook).not.toHaveBeenCalled();
  });

  it('Business: web address flows and charts keep running with their saved key', async () => {
    publish(BUSINESS);
    expect((await workflowService.executeWorkflow('flow-webhook', { chatId: '' })).code).toBe(0);
    expect(callWebhook).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://crm.invalid/hook', credentialId: 'cred-1' }));
    expect((await workflowService.executeWorkflow('flow-graph-linked', { chatId: '', autoConfirm: true })).code).toBe(0);
    expect(callWebhook).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('rechecks before the web address step when access is lost during a run', async () => {
    publish(BUSINESS);
    sendMessage.mockImplementation(async () => {
      window.dispatchEvent(new CustomEvent('auth:permissions-updated', { detail: PRO }));
      return { code: 0, message: 'sent', data: null };
    });
    const result = await workflowService.executeWorkflow('flow-graph-mixed', { chatId: '', autoConfirm: true });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(result.code).toBe(-1);
    expect(result.message).toBe(WORKFLOW_INTEGRATION_DENIED);
    expect(callWebhook).not.toHaveBeenCalled();
  });

  it('sign-out stops scheduled web address flows and records the refusal as a failed run', async () => {
    publish(BUSINESS);
    publish(SIGNED_OUT);
    const scheduled = { ...plainWebhookFlow, action: JSON.stringify({ ...JSON.parse(plainWebhookFlow.action), schedule: { enabled: true, intervalMinutes: 5, nextRunAt: new Date(Date.now() - 60_000).toISOString() } }) };
    FLOWS[scheduled.id] = scheduled;
    // The scheduler claims the due time in the local database before it does anything else.
    await initializeDatabase('integration-access-schedule', { skipDefaults: true });
    await getCurrentDatabase().actions.put(scheduled);
    const update = vi.spyOn(hybridDataProvider.actions, 'update').mockResolvedValue(undefined);
    try {
      await workflowSchedulerService.executeWorkflow(scheduled);
    } finally {
      FLOWS[plainWebhookFlow.id] = plainWebhookFlow;
      await closeAllDatabases();
    }
    expect(callWebhook).not.toHaveBeenCalled();
    expect(getCredentialAuth).not.toHaveBeenCalled();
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
  it.each([['paid Pro', PRO], ['Pro trial', PRO_TRIAL]])('%s: never reads keys and starts new flows as messages', async (_label, permissions) => {
    renderFlows(permissions);
    await screen.findByText('Synthetic birthday note');
    await settle();
    fireEvent.click(await screen.findByRole('button', { name: 'New flow' }));
    expect(await screen.findByLabelText('Write my own')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Send to your system/ })).toBeNull();
    expect(screen.queryByPlaceholderText('https://')).toBeNull();

    fireEvent.change(screen.getByPlaceholderText('For example: Look up order'), { target: { value: 'Synthetic note' } });
    fireEvent.change(screen.getByLabelText('Write my own'), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(hybridDataProvider.actions.create).toHaveBeenCalledTimes(1));
    const saved = hybridDataProvider.actions.create.mock.calls[0][0];
    expect(saved.actionType).toBe('message');
    expect(saved.action).not.toHaveProperty('webhookUrl');
    expect(getAllCredentials).not.toHaveBeenCalled();
    expect(addCredential).not.toHaveBeenCalled();
  });

  it('Pro: an existing web address flow is kept read-only, hides its key and token, and can be deleted', async () => {
    renderFlows(PRO, [webhookFlow, messageFlow]);
    fireEvent.click(await screen.findByText('Synthetic CRM push'));
    expect(await screen.findByRole('note')).toHaveTextContent('needs WAPro Business');
    expect(screen.queryByLabelText('Token (optional)')).toBeNull();
    expect(screen.queryByText('How your system checks the request')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('synthetic-token-value');
    expect(getAllCredentials).not.toHaveBeenCalled();
  });

  it('Pro: the flow chart offers no web address step and locks saved charts that have one', async () => {
    renderFlows(PRO, [graphMessageThenWebhook, messageFlow]);
    fireEvent.click(await screen.findByRole('radio', { name: 'Flow chart' }));
    const palette = (await screen.findByText('Node Library')).closest('aside');
    expect(within(palette).getByText('Send Message')).toBeInTheDocument();
    expect(within(palette).queryByText('Webhook')).toBeNull();
    expect(screen.getByRole('note')).toHaveTextContent('needs WAPro Business');
    // The saved chart is shown read-only: Save stays disabled.
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(getAllCredentials).not.toHaveBeenCalled();
  });

  it('Business: keeps web address flows, keys and the key form', async () => {
    renderFlows(BUSINESS, [webhookFlow]);
    await waitFor(() => expect(getAllCredentials).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: 'New flow' }));
    expect(await screen.findByRole('radio', { name: /Send to your system/ })).toBeChecked();
    expect(screen.getByPlaceholderText('https://')).toBeInTheDocument();
  });

  it.each([
    ['plugins allowed, keys denied', BUSINESS_NO_KEYS],
    ['Flows only', BUSINESS_FLOWS_ONLY],
  ])('Business role (%s): creates a plain web address flow with no key list, token or key read', async (_label, permissions) => {
    renderFlows(permissions, [plainWebhookFlow, webhookFlow]);
    await screen.findByText('Synthetic plain push');
    await settle();
    fireEvent.click(await screen.findByRole('button', { name: 'New flow' }));
    expect(await screen.findByRole('radio', { name: /Send to your system/ })).toBeChecked();
    fireEvent.change(screen.getByPlaceholderText('For example: Look up order'), { target: { value: 'Synthetic push' } });
    fireEvent.change(screen.getByPlaceholderText('https://'), { target: { value: 'https://plain.invalid/new' } });
    fireEvent.click(screen.getByRole('button', { name: /Advanced/ }));
    expect(screen.queryByLabelText('Token (optional)')).toBeNull();
    expect(screen.queryByRole('option', { name: 'Synthetic key' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New key' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(hybridDataProvider.actions.create).toHaveBeenCalledTimes(1));
    const saved = hybridDataProvider.actions.create.mock.calls[0][0];
    const action = typeof saved.action === 'string' ? JSON.parse(saved.action) : saved.action;
    expect(action.webhookUrl).toBe('https://plain.invalid/new');
    expect(action).not.toHaveProperty('credentialId');
    expect(action).not.toHaveProperty('token');
    expect(getAllCredentials).not.toHaveBeenCalled();
    expect(addCredential).not.toHaveBeenCalled();
  });

  it('Business role without keys: a flow with a saved key stays read-only', async () => {
    renderFlows(BUSINESS_NO_KEYS, [webhookFlow]);
    fireEvent.click(await screen.findByText('Synthetic CRM push'));
    expect(await screen.findByRole('note')).toHaveTextContent('needs WAPro Business');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(document.body.innerHTML).not.toContain('synthetic-token-value');
    expect(getAllCredentials).not.toHaveBeenCalled();
  });

  it('Business role without keys: the flow chart keeps the web address step', async () => {
    renderFlows(BUSINESS_NO_KEYS, [plainWebhookFlow]);
    fireEvent.click(await screen.findByRole('radio', { name: 'Flow chart' }));
    const palette = (await screen.findByText('Node Library')).closest('aside');
    expect(within(palette).getByText('Webhook')).toBeInTheDocument();
    expect(getAllCredentials).not.toHaveBeenCalled();
  });

  it('Business role with keys but no plugin management keeps web address flows and keys', async () => {
    renderFlows(BUSINESS_KEYS_NO_PLUGINS, [webhookFlow]);
    await waitFor(() => expect(getAllCredentials).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByText('Synthetic CRM push'));
    fireEvent.click(screen.getByRole('button', { name: /Advanced/ }));
    expect(await screen.findByRole('option', { name: 'Synthetic key' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  it('Pro with management pages but no entitlement reads no keys and offers no web address step', async () => {
    renderFlows(PRO_WITH_PAGES);
    await screen.findByText('Synthetic birthday note');
    await settle();
    fireEvent.click(await screen.findByRole('button', { name: 'New flow' }));
    expect(await screen.findByLabelText('Write my own')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Send to your system/ })).toBeNull();
    expect(getAllCredentials).not.toHaveBeenCalled();
  });

  it('Business role without key creation can pick keys but not add them', async () => {
    renderFlows(BUSINESS_READ_KEYS, [webhookFlow]);
    fireEvent.click(await screen.findByText('Synthetic CRM push'));
    fireEvent.click(screen.getByRole('button', { name: /Advanced/ }));
    expect(await screen.findByRole('option', { name: 'Synthetic key' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New key' })).toBeNull();
  });

  it('downgrade while open drops loaded keys and locks the open web address flow', async () => {
    const view = renderFlows(BUSINESS, [webhookFlow]);
    fireEvent.click(await screen.findByText('Synthetic CRM push'));
    fireEvent.click(screen.getByRole('button', { name: /Advanced/ }));
    expect(await screen.findByRole('option', { name: 'Synthetic key' })).toBeInTheDocument();

    view.rerenderWith(PRO);
    await waitFor(() => expect(screen.queryByRole('option', { name: 'Synthetic key' })).toBeNull());
    expect(screen.getByRole('note')).toHaveTextContent('needs WAPro Business');
    expect(getAllCredentials).toHaveBeenCalledTimes(1);
  });
});
