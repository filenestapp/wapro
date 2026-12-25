import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import ContactSelector from '../../src/components/ContactSelector';
import Contacts from '../../src/pages/Contacts';
import FlowEditor from '../../src/pages/Workflows/components/FlowEditor';
import Workflows from '../../src/pages/Workflows';
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider';
import WorkflowNodeProperties from '../../src/pages/Workflows/components/designer/WorkflowNodeProperties';
import { WORKFLOW_NODE_TYPES } from '../../src/pages/Workflows/utils/workflowGraph';
import { initialWorkflowState } from '../../src/pages/Workflows/utils/workflowHelpers';
import { setChatsKnown } from '../../src/services/chatsKnown';
import { contactService } from '../../src/services/contactService';
import { authService } from '../../src/services/authService';
import whatsappService from '../../src/services/whatsapp';
import { switchUserDatabase } from '../../src/utils/database';

const t = (key, values) => (values?.count === undefined ? key : `${key}(${values.count})`);
const hasOperation = vi.fn(() => true);
const notification = { showAlert: vi.fn(), showConfirm: vi.fn() };
vi.mock('../../src/hooks/useTranslation', () => ({ useTranslation: () => ({ t }) }));
vi.mock('../../src/contexts/NotificationContext', () => ({ useNotification: () => notification }));
vi.mock('../../src/contexts/ExtensionPermissionContext', () => ({ useExtensionPermissions: () => ({ hasOperation }) }));

const contact = (id, name, info = {}) => ({ id, contactInfo: { id, name, serverName: 'Personal', ...info }, customData: {} });
const people = [contact('1@lid', 'Ann', { hasChat: true }), contact('2@lid', 'Member One'), contact('3@lid', 'Member Two')];

beforeEach(() => {
  vi.spyOn(contactService, 'list').mockResolvedValue(people);
  vi.spyOn(whatsappService, 'request').mockResolvedValue([]);
  switchUserDatabase('other-contacts');
  setChatsKnown(true);
});
afterEach(() => { cleanup(); setChatsKnown(false); hasOperation.mockImplementation(() => true); vi.restoreAllMocks(); });

const switchesToThemAndBack = async () => {
  expect(await screen.findByText('ocHidden(2)')).toBeVisible();
  expect(screen.queryByText(/Member One/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'ocShow' }));
  expect(await screen.findByText(/Member One/)).toBeVisible();
  expect(screen.queryByText(/Ann/)).toBeNull();
  expect(screen.getByText('ocShowing(2)')).toBeVisible();
  expect(screen.getByText('ocWho')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'ocBack' }));
  expect(await screen.findByText(/Ann/)).toBeVisible();
  expect(screen.queryByText(/Member One/)).toBeNull();
};

it('the contacts page leaves out people without any contact, says so, and shows them with one click', async () => {
  render(<Contacts />);
  await screen.findByText('Ann');
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ctTitle1');
  await switchesToThemAndBack();
});

it('a search says how many it found among them', async () => {
  render(<Contacts />);
  await screen.findByText('Ann');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'two' } });
  expect(await screen.findByText('ocHidden(1)')).toBeVisible();
});

it('selected ones are listed among the selected', async () => {
  render(<Contacts />);
  await screen.findByText('Ann');
  fireEvent.click(screen.getByRole('button', { name: 'ocShow' }));
  await screen.findByText('Member One');
  fireEvent.click(screen.getAllByRole('checkbox')[0]); // all that are listed
  expect(screen.getByText('ctSelectedCount(2)')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'ocBack' }));
  fireEvent.click(screen.getByRole('button', { name: 'ctMoreFilters' }));
  fireEvent.click(screen.getByLabelText('ctSelectedOnly'));
  expect(await screen.findByText('Member One')).toBeVisible();
  expect(screen.getByText('Member Two')).toBeVisible();
});

const Picker = ({ start = [] }) => {
  const [value, setValue] = useState(start);
  return <><ContactSelector contacts={people} value={value} onChange={setValue} inline /><output data-testid="chosen">{value.join()}</output></>;
};

it('a picker does the same, and selects all of what it lists', async () => {
  render(<Picker />);
  await switchesToThemAndBack();
  fireEvent.click(await screen.findByRole('button', { name: 'selectAll' }));
  expect(screen.getByTestId('chosen')).toHaveTextContent(/^1@lid$/);
});

it('a picker lists a person that was chosen before', async () => {
  render(<Picker start={['2@lid']} />);
  expect(await screen.findByText(/Member One/)).toBeVisible();
  expect(screen.queryByText(/Member Two/)).toBeNull();
});

it('a picker lists and counts a person with two saved IDs once, with the one that is selected', async () => {
  const twice = [contact('4@lid', 'Bea', { hasChat: true, duplicateIds: ['5@c.us'] }), contact('5@c.us', 'Bea Number', { hasChat: true })];
  render(<ContactSelector contacts={[people[0], ...twice]} value={['5@c.us']} onChange={vi.fn()} inline />);
  expect(await screen.findByText(/^Bea Number/)).toBeVisible();
  expect(screen.getAllByText(/^Bea/)).toHaveLength(1);
  // The selected one is also found by what only the other one has.
  fireEvent.change(screen.getByPlaceholderText('searchContacts'), { target: { value: '4@lid' } });
  await waitFor(() => expect(screen.queryByText(/^Ann/)).toBeNull());
  expect(screen.getAllByText(/^Bea/).map(row => row.textContent)).toEqual([expect.stringContaining('Bea Number')]);
  expect(screen.getByRole('button', { name: /Personal/ })).toHaveTextContent('2');
});

it('the flow editor says how many people get the message now', async () => {
  const counts = { 0: 7, 1: 2 };
  const countRecipients = vi.fn(async filters => counts[filters?.selectedTags?.length ?? 0]);
  const Editor = () => {
    const [form, setForm] = useState({ ...initialWorkflowState, actionType: 'message', contactFilters: null });
    return <FlowEditor mode="create" form={form} setForm={setForm} canUpdate workflows={[]} countRecipients={countRecipients} messageTemplates={[]}
      labels={[]} tags={['A']} actions={[]} onSave={vi.fn()} onDelete={vi.fn()} onClose={vi.fn()} onOpenChart={vi.fn()} t={t} />;
  };
  await act(async () => { render(<Editor />); });
  expect(await screen.findByText('ocFlowCount(7)')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'A' }));
  await waitFor(() => expect(screen.getByText('ocFlowCount(2)')).toBeVisible());
});

it('another tab of a picker starts with the own contacts and lists all groups', async () => {
  const team = contact('team@g.us', 'Team', { serverName: 'Groups', isGroup: true });
  render(<ContactSelector contacts={[...people, team]} value={[]} onChange={vi.fn()} inline />);
  fireEvent.click(await screen.findByRole('button', { name: 'ocShow' }));
  fireEvent.click(screen.getByRole('button', { name: /Groups/ }));
  expect(await screen.findByText(/^Team/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Personal/ }));
  expect(await screen.findByText(/Ann/)).toBeVisible();
});

it('says that the chats are still loading, also if nobody is left out, and stops when they are known', async () => {
  setChatsKnown(false);
  render(<ContactSelector contacts={[people[0]]} value={[]} onChange={vi.fn()} inline />);
  expect(await screen.findByText('ocChatsLoading')).toBeVisible();
  act(() => setChatsKnown(true));
  expect(screen.queryByText('ocChatsLoading')).toBeNull();
});

it('a message step in a flow chart says how many people get it, and counts again when the chats are known', async () => {
  setChatsKnown(false);
  let count = 3;
  const countRecipients = vi.fn(async () => count);
  render(<WorkflowNodeProperties node={{ id: 'm', type: WORKFLOW_NODE_TYPES.MESSAGE, data: { contactFilters: null } }} onChange={vi.fn()} countRecipients={countRecipients} t={t} />);
  expect(await screen.findByText('ocFlowCount(3) ocFlowLoading')).toBeVisible();
  count = 9;
  act(() => setChatsKnown(true));
  expect(await screen.findByText('ocFlowCount(9)')).toBeVisible();
  expect(screen.getByText('ocFlowWho')).toBeVisible();
});

it('the list of flows says that a due flow for everybody waits for the chats', async () => {
  setChatsKnown(false);
  const signedIn = vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
  const flow = (id, nextRunAt, contactFilters = null) => ({ id, name: id, isDefault: false, label: 'frontend', action: JSON.stringify({ customMessage: 'Hi', contactFilters, schedule: { enabled: true, intervalDays: 1, nextRunAt } }) });
  const past = new Date(Date.now() - 60_000).toISOString();
  vi.spyOn(hybridDataProvider.actions, 'list').mockResolvedValue([
    flow('due', past), flow('later', new Date(Date.now() + 3600_000).toISOString()), flow('tagged', past, { selectedTags: ['A'] }),
  ]);
  render(<Workflows />);
  const row = async name => (await screen.findByText(name)).closest('li');
  expect(await row('due')).toHaveTextContent('fpWaitingForChats');
  expect(await row('later')).not.toHaveTextContent('fpWaitingForChats');
  expect(await row('tagged')).not.toHaveTextContent('fpWaitingForChats');
  act(() => setChatsKnown(true));
  expect(screen.queryByText('fpWaitingForChats')).toBeNull();
  // It does not run by itself then.
  const waits = () => { act(() => setChatsKnown(true)); act(() => setChatsKnown(false)); return screen.queryAllByText('fpWaitingForChats').length; };
  expect(waits()).toBe(1);
  signedIn.mockReturnValue(false);
  expect(waits()).toBe(0);
  signedIn.mockReturnValue(true);
  const forNumber = vi.spyOn(authService, 'isWaitingForNumber').mockReturnValue(true);
  expect(waits()).toBe(0);
  forNumber.mockReturnValue(false);
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  expect(waits()).toBe(0);
  online.mockReturnValue(true);
  // It becomes due while the page is open.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now: Date.now() });
  try {
    expect(waits()).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(3610_000); });
    expect(screen.getAllByText('fpWaitingForChats')).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});

it('the contacts page says how many were not imported, and imports and shows them with one click', async () => {
  const [ann, ...members] = people;
  contactService.list.mockResolvedValue([ann]);
  // A reading that began before the click can still name them.
  vi.spyOn(contactService, 'notImported').mockImplementation(saved => members.filter(({ id }) => !saved.some(each => each.id === id)));
  vi.spyOn(contactService, 'importOthers').mockImplementation(async () => { contactService.list.mockResolvedValue([ann, ...members]); });
  render(<Contacts />);
  expect(await screen.findByText(/^ocNotImported\(2\)/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'ocImport' }));
  expect(await screen.findByText('Member One')).toBeVisible();
  expect(screen.queryByText(/^ocNotImported/)).toBeNull();
});

it('the contacts page says nothing about them until the chats are known, or without the permission to sync', async () => {
  vi.spyOn(contactService, 'notImported').mockReturnValue(people.slice(1));
  setChatsKnown(false);
  render(<Contacts />);
  await screen.findByText('Ann');
  expect(screen.queryByText(/^ocNotImported/)).toBeNull();
  act(() => setChatsKnown(true));
  expect(screen.getByText(/^ocNotImported\(2\)/)).toBeVisible();
  cleanup();
  hasOperation.mockImplementation(operation => operation !== 'contacts:sync');
  render(<Contacts />);
  await screen.findByText('Ann');
  expect(screen.queryByText(/^ocNotImported/)).toBeNull();
});
