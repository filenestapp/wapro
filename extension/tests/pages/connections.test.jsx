import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TranslationProvider } from '../../src/hooks/useTranslation';
import { ExtensionPermissionProvider } from '../../src/contexts/ExtensionPermissionContext';
import { translations } from '../../src/i18n/translations';
import Connections from '../../src/pages/Connections';
import { APIError } from '../../src/services/apiClient';
import { authService } from '../../src/services/authService';
import { integrationService } from '../../src/services/integrationService';
import {
  actionForm, actionInput, actionProblem, answerFields, connectionForm, connectionInput, connectionProblem, needsSecret, outputName, row, sampleInput, usedInputs,
} from '../../src/pages/Connections/utils/connectionForm';

const en = translations.en;
const CONNECTION = { id: 'con-1', name: 'Order system', scope: 'team', editable: true, baseUrl: 'https://api.example.com/v1', auth: { type: 'api_key', in: 'header', name: 'X-Api-Key' }, hasSecret: true, version: 3 };
const ACTION = {
  id: 'act-1', name: 'Find order', scope: 'team', editable: true, connectionId: 'con-1', kind: 'read', inputs: ['contact.phone'], version: 2,
  request: { method: 'GET', path: '/orders', query: { phone: '{{contact.phone}}' }, headers: {}, body: null }, output: { status: '$.items[0].status' }, timeoutSeconds: 30,
};

describe('connection form', () => {
  it('asks for the key when there is none, or when the host or the sign-in changed', () => {
    const form = connectionForm(CONNECTION);
    expect(form.secret).toBe('');
    expect(needsSecret(form, CONNECTION)).toBe(false);
    expect(needsSecret({ ...form, baseUrl: 'https://api.example.com/v2' }, CONNECTION)).toBe(false);
    expect(needsSecret({ ...form, baseUrl: 'https://other.example.com/v1' }, CONNECTION)).toBe(true);
    expect(needsSecret({ ...form, keyName: 'X-Other' }, CONNECTION)).toBe(true);
    expect(needsSecret({ ...form, authType: 'none' }, CONNECTION)).toBe(false);
    expect(needsSecret(form, { ...CONNECTION, hasSecret: false })).toBe(true);
    expect(connectionProblem({ ...form, baseUrl: 'http://api.example.com' }, CONNECTION)).toBe('cnNeedAddress');
  });

  it('sends a typed key only, the scope on creation only and the version on changes only', () => {
    const form = connectionForm(CONNECTION);
    expect(connectionInput(form, CONNECTION)).toEqual({ name: 'Order system', version: 3, baseUrl: CONNECTION.baseUrl, auth: CONNECTION.auth });
    expect(connectionInput({ ...form, secret: 's', authType: 'bearer' })).toEqual({ name: 'Order system', scope: 'team', baseUrl: CONNECTION.baseUrl, auth: { type: 'bearer' }, secret: { value: 's' } });
    expect(connectionInput({ ...form, secret: 's', authType: 'none' }, CONNECTION)).not.toHaveProperty('secret');
  });
});

describe('connection with renewed tokens', () => {
  const auth = { type: 'oauth2', tokenUrl: 'https://accounts.example.com/token', clientId: 'client', scope: 'a.READ', scheme: 'Example', params: { org: '7', zone: 'x' } };
  const crm = { ...CONNECTION, auth };

  it('gives unchanged settings back and asks for the secret when any of them changed', () => {
    const form = connectionForm(crm);
    expect(connectionInput(form, crm).auth).toEqual(auth);
    expect(needsSecret(form, crm)).toBe(false);
    expect(needsSecret({ ...form, params: [...form.params].reverse() }, crm)).toBe(false);
    for (const change of [{ tokenUrl: 'https://accounts.example.com/other' }, { clientId: 'x' }, { tokenScope: '' }, { scheme: '' }, { params: [] }]) {
      expect(needsSecret({ ...form, ...change }, crm)).toBe(true);
    }
  });

  it('finds mistakes and leaves out what is empty', () => {
    const form = { ...connectionForm(), name: 'CRM', baseUrl: 'https://api.example.com', authType: 'oauth2', secret: 's', tokenUrl: ' https://accounts.example.com/token ', clientId: 'client' };
    expect(connectionProblem(form)).toBe('');
    expect(connectionInput(form).auth).toEqual({ type: 'oauth2', tokenUrl: 'https://accounts.example.com/token', clientId: 'client', scheme: 'Bearer' });
    expect(connectionProblem({ ...form, tokenUrl: 'http://accounts.example.com' })).toBe('cnNeedTokenUrl');
    expect(connectionProblem({ ...form, clientId: ' ' })).toBe('cnNeedClientId');
    expect(connectionProblem({ ...form, params: [row('org', '')] })).toBe('cnNeedParamValue');
    expect(connectionProblem({ ...form, params: [row('', '7')] })).toBe('cnNeedFieldName');
    expect(connectionProblem({ ...form, secret: '' })).toBe('cnNeedSecret');
  });
});

describe('action form', () => {
  it('gives an unchanged action back as it was', () => {
    const { id, scope, editable, inputs, ...stored } = ACTION;
    expect(actionInput(actionForm(ACTION), ACTION)).toEqual(stored);
    const body = { customer: { phone: '{{contact.phone}}' }, note: 5 };
    const nested = { ...ACTION, kind: 'write', request: { ...ACTION.request, method: 'POST', body } };
    expect(actionForm(nested).bodyMode).toBe('json');
    expect(actionInput(actionForm(nested)).request.body).toEqual(body);
    expect(actionForm({ ...nested, request: { ...nested.request, body: { phone: '{{contact.phone}}' } } }).bodyMode).toBe('fields');
  });

  it('lists what is sent and finds mistakes', () => {
    const form = actionForm(ACTION);
    expect(usedInputs({ ...form, path: '/x/{{ user.id }}/{{what}}' })).toEqual(['contact.phone', 'user.id', 'what']);
    expect(actionProblem(form)).toBe('');
    expect(actionProblem({ ...form, path: '/{{what}}' })).toBe('cnUnknownInput');
    expect(actionProblem({ ...form, output: [row('1a', '$.a')] })).toBe('cnBadOutputName');
    expect(actionProblem({ ...form, output: [row('a', 'a')] })).toBe('cnBadOutputPath');
    expect(actionProblem({ ...form, query: [row('a', '1'), row('a', '2')] })).toBe('cnFieldTwice');
    expect(actionProblem({ ...form, query: [row('', '1')] })).toBe('cnNeedFieldName');
    expect(actionProblem({ ...form, method: 'POST', bodyMode: 'json', bodyJson: '{' })).toBe('cnBadJson');
    expect(actionInput({ ...form, method: 'DELETE' }).kind).toBe('write');
  });

  it('offers the values of an answer with paths the server reads', () => {
    expect(answerFields({ items: [{ status: 'open', 'first name': 'Ann', "it's": 1 }], total: 2 }).map(({ path }) => path)).toEqual(['$.items[0].status', "$.items[0]['first name']", '$.total']);
    expect(outputName('first name', [])).toBe('first_name');
    expect(outputName('status', [row('status', '$.a')])).toBe('status2');
    expect(outputName('订单', [])).toBe('value');
  });

  it('shapes sample values like a run', () => {
    expect(sampleInput(['contact.tags', 'contact.isGroup', 'contact.phone', 'chat.messages'], { 'contact.tags': 'VIP, new', 'contact.phone': '1' })).toEqual({
      contact: { tags: ['VIP', 'new'], isGroup: false, phone: '1' }, chat: { messages: [] },
    });
  });
});

const open = async ({ canEdit = true, role = 'owner', connections = [CONNECTION], actions = [ACTION] } = {}) => {
  vi.spyOn(authService, 'getState').mockReturnValue({ userAuth: { user: { id: 1, role } } });
  vi.spyOn(integrationService, 'listConnections').mockResolvedValue(connections);
  vi.spyOn(integrationService, 'listActions').mockResolvedValue(actions);
  render(
    <TranslationProvider>
      <ExtensionPermissionProvider pagePermissions={{ credentials: true }} operationPermissions={{ 'credentials:update': canEdit }}>
        <Connections />
      </ExtensionPermissionProvider>
    </TranslationProvider>,
  );
  await screen.findByRole('heading', { name: en.spConnections });
};
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name) => fireEvent.click(screen.getByRole('button', { name }));

describe('Connections page', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('creates a connection, says where the key is kept and never shows it again', async () => {
    const save = vi.spyOn(integrationService, 'saveConnection').mockResolvedValue(CONNECTION);
    await open({ connections: [], actions: [] });
    fireEvent.click(await screen.findByRole('button', { name: en.cnNewConnection }));
    expect(screen.getByText(en.cnKeyNote)).toBeInTheDocument();
    type(en.cnName, 'Order system');
    type(en.cnAddress, 'https://api.example.com/v1');
    fireEvent.click(screen.getByRole('radio', { name: en.cnScope_team }));
    type(en.cnKeyName, 'X-Api-Key');
    click(en.lbAdd);
    expect(screen.getByRole('alert')).toHaveTextContent(en.cnNeedSecret);
    expect(save).not.toHaveBeenCalled();
    type(en.cnSecret_api_key, 'synthetic-key');

    integrationService.listConnections.mockResolvedValue([CONNECTION]);
    click(en.lbAdd);
    await screen.findByRole('complementary', { name: en.cnEditConnection });
    expect(save).toHaveBeenCalledExactlyOnceWith({
      name: 'Order system', scope: 'team', baseUrl: 'https://api.example.com/v1', auth: { type: 'api_key', in: 'header', name: 'X-Api-Key' }, secret: { value: 'synthetic-key' },
    }, undefined);
    expect(screen.getByLabelText(en.cnSecret_api_key)).toHaveValue('');
    expect(JSON.stringify(localStorage)).not.toContain('synthetic-key');
  });

  it('creates a connection that renews its token, with the client secret only in the saved secret', async () => {
    const save = vi.spyOn(integrationService, 'saveConnection').mockResolvedValue(CONNECTION);
    await open({ connections: [], actions: [] });
    fireEvent.click(await screen.findByRole('button', { name: en.cnNewConnection }));
    type(en.cnName, 'CRM');
    type(en.cnAddress, 'https://api.example.com/v1');
    fireEvent.click(screen.getByRole('radio', { name: en.cnAuth_oauth2 }));
    click(en.lbAdd);
    expect(screen.getByRole('alert')).toHaveTextContent(en.cnNeedTokenUrl);
    type(en.cnTokenUrl, 'https://accounts.example.com/token');
    type('Client ID', 'client');
    type(en.cnSecret_oauth2, 'synthetic-secret');
    type(en.cnTokenScope, 'a.READ');
    type(en.cnScheme, 'Example');
    click(en.cnAddField);
    const extra = within(screen.getByRole('group', { name: en.cnTokenParams }));
    fireEvent.change(extra.getByLabelText(en.cnRowName), { target: { value: 'org' } });
    fireEvent.change(extra.getByLabelText(en.cnRowValue), { target: { value: '7' } });
    click(en.lbAdd);
    await waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith({
      name: 'CRM', scope: 'personal', baseUrl: 'https://api.example.com/v1',
      auth: { type: 'oauth2', tokenUrl: 'https://accounts.example.com/token', clientId: 'client', scope: 'a.READ', scheme: 'Example', params: { org: '7' } },
      secret: { value: 'synthetic-secret' },
    }, undefined));
  });

  it('offers team connections to the workspace owner only', async () => {
    await open({ role: 'member', connections: [] });
    fireEvent.click(await screen.findByRole('button', { name: en.cnNewConnection }));
    expect(screen.queryByRole('radio', { name: en.cnScope_team })).toBeNull();
  });

  it('shows members the team actions without anything to edit', async () => {
    const { id, name, scope } = CONNECTION;
    const { request, output, version, timeoutSeconds, ...seen } = ACTION;
    await open({ role: 'member', connections: [{ id, name, scope, editable: false }], actions: [{ ...seen, editable: false }] });
    expect(await screen.findByText('Find order')).toBeInTheDocument();
    expect(screen.getByText('Sends: phone number')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit/ })).toBeNull();
    expect(screen.queryByRole('button', { name: en.cnNewAction })).toBeNull();
    expect(screen.getByRole('button', { name: 'Latest runs of “Find order”' })).toBeInTheDocument();
  });

  it('hides every edit control without the permission', async () => {
    await open({ canEdit: false });
    expect(await screen.findByText('Find order')).toBeInTheDocument();
    for (const name of [en.cnNewConnection, en.cnNewAction, /Edit/]) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('warns without output fields, tries the action out and takes fields from the answer', async () => {
    const test = vi.spyOn(integrationService, 'testAction').mockResolvedValue({ runId: 'r', output: { items: [{ status: 'open' }] }, durationMs: 12 });
    const save = vi.spyOn(integrationService, 'saveAction').mockResolvedValue(ACTION);
    await open({ actions: [] });
    fireEvent.click(await screen.findByRole('button', { name: en.cnNewAction }));
    const drawer = within(screen.getByRole('complementary', { name: en.cnNewAction }));
    expect(drawer.getByRole('note')).toHaveTextContent(en.cnNoOutputWarning);
    type(en.cnName, 'Find order');
    type(en.cnPath, '/orders/');
    fireEvent.change(drawer.getByLabelText(en.cnInsertInPath), { target: { value: 'contact.phone' } });
    expect(screen.getByLabelText(en.cnPath)).toHaveValue('/orders/{{contact.phone}}');
    expect(drawer.getByText('Sends: phone number')).toBeInTheDocument();
    type('phone number', '6580001111');
    click(en.cnTest);
    fireEvent.click(await drawer.findByRole('button', { name: 'status: open' }));
    expect(test.mock.calls[0][1]).toEqual({ contact: { phone: '6580001111' } });
    expect(test.mock.calls[0][0]).toMatchObject({ connectionId: 'con-1', kind: 'read', output: {} });
    expect(drawer.queryByRole('note')).toBeNull();
    click(en.lbAdd);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0][0]).toMatchObject({ name: 'Find order', request: { method: 'GET', path: '/orders/{{contact.phone}}' }, output: { status: '$.items[0].status' } });
  });

  it('offers the current version when the item was changed elsewhere', async () => {
    vi.spyOn(integrationService, 'saveConnection').mockRejectedValue(new APIError('x', 409, 'INTEGRATION_CHANGED', null, false));
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit “Order system”' }));
    click(en.lbSave);
    expect(await screen.findByText(en.cnErrChanged)).toBeInTheDocument();
    integrationService.listConnections.mockResolvedValue([{ ...CONNECTION, name: 'Renamed', version: 4 }]);
    click(en.cnReload);
    await waitFor(() => expect(screen.getByLabelText(en.cnName)).toHaveValue('Renamed'));
  });

  it('tests a saved connection with a request that changes nothing', async () => {
    const test = vi.spyOn(integrationService, 'testAction').mockRejectedValue(new APIError('x', 502, 'INTEGRATION_RUN_FAILED', { type: 'auth_failed' }, false));
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit “Order system”' }));
    type(en.cnTestPath, '/me');
    click(en.cnTest);
    expect(await screen.findByText(en.cnRun_auth_failed)).toBeInTheDocument();
    expect(test).toHaveBeenCalledWith({ connectionId: 'con-1', kind: 'read', request: { method: 'GET', path: '/me' }, output: {} }, {});
  });

  it('deletes after a question and lists the latest runs', async () => {
    const remove = vi.spyOn(integrationService, 'deleteAction').mockResolvedValue(undefined);
    vi.spyOn(integrationService, 'listRuns').mockResolvedValue([
      { runId: 'r2', actionId: 'act-1', userId: 1, startedAt: '2026-12-24T00:00:00Z', durationMs: 5, result: 'ok', upstreamStatus: 200, test: false },
      { runId: 'r1', actionId: 'act-1', userId: 9, startedAt: '2026-12-24T00:00:00Z', durationMs: 5, result: 'timeout', upstreamStatus: null, test: false },
    ]);
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Latest runs of “Find order”' }));
    expect(await screen.findByText(en.cnRun_timeout)).toBeInTheDocument();
    expect(screen.getByText(/member 9/)).toBeInTheDocument();
    expect(integrationService.listRuns).toHaveBeenCalledWith({ actionId: 'act-1', before: undefined, limit: 20 });

    click('Edit “Find order”');
    click(en.lbDelete);
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: en.lbDelete }).at(-1));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('act-1'));
  });

  it('does not show a run without a known result as failed', async () => {
    const run = { actionId: 'act-1', userId: 1, startedAt: '2026-12-24T00:00:00Z', upstreamStatus: null, test: false };
    vi.spyOn(integrationService, 'listRuns').mockResolvedValue([
      { ...run, runId: 'r2', durationMs: 0, result: 'unknown' }, { ...run, runId: 'r1', durationMs: 7, result: 'timeout' },
    ]);
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Latest runs of “Find order”' }));
    const unknown = await screen.findByText(en.cnRunUnknown);
    const failed = screen.getByText(en.cnRun_timeout);
    expect(unknown.className).not.toBe(failed.className);
    expect(unknown.closest('li')).not.toHaveTextContent(' ms');
    expect(failed.closest('li')).toHaveTextContent('7 ms');
    expect(screen.queryByText(en.cnRunFailed)).toBeNull();
  });

  it('asks before it drops what was typed, and Esc answers only the question', async () => {
    await open();
    const esc = () => fireEvent.keyDown(document, { key: 'Escape' });
    const edit = () => screen.queryByRole('complementary', { name: en.cnEditConnection });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit “Order system”' }));
    esc();
    expect(edit()).toBeNull();

    click('Edit “Order system”');
    type(en.cnName, 'Typed');
    click(en.cancel);
    expect(screen.getByText(en.cnDiscardTitle)).toBeInTheDocument();
    esc();
    expect(screen.queryByText(en.cnDiscardTitle)).toBeNull();
    click('Edit “Find order”');
    click(en.cnKeepEditing);
    expect(screen.getByLabelText(en.cnName)).toHaveValue('Typed');

    click(en.lbDelete);
    esc();
    expect(screen.queryByText('Delete “Order system”?')).toBeNull();
    expect(edit()).toBeInTheDocument();

    click('Edit “Find order”');
    click(en.cnDiscard);
    expect(screen.getByLabelText(en.cnName, { selector: '#cn-action-name' })).toHaveValue('Find order');
    esc();
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('stays closed when it was closed during a save', async () => {
    let saved;
    vi.spyOn(integrationService, 'saveConnection').mockReturnValue(new Promise((resolve) => { saved = resolve; }));
    await open({ connections: [] });
    fireEvent.click(await screen.findByRole('button', { name: en.cnNewConnection }));
    type(en.cnName, 'Order system');
    type(en.cnAddress, 'https://api.example.com/v1');
    type(en.cnSecret_api_key, 'synthetic-key');
    type(en.cnKeyName, 'X-Api-Key');
    click(en.lbAdd);
    click(en.cancel);
    click(en.cnDiscard);
    integrationService.listConnections.mockResolvedValue([CONNECTION]);
    saved(CONNECTION);
    expect(await screen.findByRole('heading', { name: /Order system/ })).toBeInTheDocument();
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});
