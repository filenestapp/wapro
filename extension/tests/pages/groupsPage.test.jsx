import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ContactSelectorOriginal from '../../src/pages/BulkMessage/components/ContactSelectorOriginal';
import { useContactFilters } from '../../src/pages/BulkMessage/hooks/useContactFilters';
import ContactDetail from '../../src/pages/Contacts/components/ContactDetail';
import Groups from '../../src/pages/Groups';
import { buildGroups, closedGroupsOf, csvFileName, customersById, customersCsv, filterGroups, filterMembers, lastMessageOf, withCustomers } from '../../src/pages/Groups/groupsModel';
import { authService } from '../../src/services/authService';
import { contactService } from '../../src/services/contactService';
import { settingService } from '../../src/services/settingService';
import { TAG_LINKS_EVENT } from '../../src/services/tagLinks/keys';
import * as syncTime from '../../src/services/syncTimeManager';
import whatsappService from '../../src/services/whatsapp';
import { switchUserDatabase, dbUtils } from '../../src/utils/database';
import { groupSyncKey } from '../../src/utils/groupSync';

const t = (key, params) => (params ? `${key} ${Object.values(params).join('/')}` : key);
const notification = { showAlert: vi.fn(), showConfirm: vi.fn() };
let allowed;
vi.mock('../../src/hooks/useTranslation', () => ({ useTranslation: () => ({ t }) }));
vi.mock('../../src/contexts/NotificationContext', () => ({ useNotification: () => notification }));
vi.mock('../../src/contexts/ExtensionPermissionContext', () => ({ useExtensionPermissions: () => ({ hasOperation: (name) => allowed.includes(name) }) }));

const group = (id, name, time, extra = {}) => ({
  id, contactInfo: { id, name, isGroup: true, preview: { t: time, type: 'chat', body: `last of ${name}`, ...extra } }, customData: {},
});
const contacts = [
  group('1@g.us', 'Buyers', 100),
  group('2@g.us', 'News', 300, { type: 'image', body: '/9j/4AAQ' }),
  group('3@g.us', 'Old team', 200),
  group('4@g.us', 'Community', 400),
  { id: '551@c.us', contactInfo: { id: '551@c.us', name: 'Ann, "VIP"', phone: '+55 1', isMyContact: true }, customData: { customTags: ['New', 'Paid'] } },
  { id: '552@c.us', contactInfo: { id: '552@c.us', name: '=1+1', phone: '+55 2', isMyContact: true }, customData: {} },
  { id: '553@c.us', contactInfo: { id: '553@c.us', pushname: 'Stranger', phone: '+55 3' }, customData: {} },
  { id: '99@lid', contactInfo: { id: '99@lid', name: 'Pair', phone: '+55 9', isMyContact: true, duplicateIds: ['559@c.us'] }, customData: {} },
  { id: '554@c.us', contactInfo: { id: '554@c.us', name: 'Myself', phone: '+55 4', isMe: true }, customData: {} },
];
const infos = [
  { id: '1@g.us', memberCount: 5, onlyAdminsSend: false, isMember: true, role: 'member' },
  { id: '2@g.us', memberCount: 9, onlyAdminsSend: true, isMember: true, role: 'member' },
  { id: '3@g.us', memberCount: 4, onlyAdminsSend: false, isMember: false },
  { id: '4@g.us', isCommunity: true },
];
const members = [
  { id: '77@lid', linkedId: '551@c.us', pushname: 'annie', phone: '77' },
  { id: '552@c.us', phone: '+55 2' },
  { id: '553@c.us', pushname: 'Stranger', phone: '+55 3' },
  { id: '88@lid', pushname: 'Hidden', phone: '88', isAdmin: true },
  { id: '554@c.us', isMe: true, phone: '+55 4', isAdmin: true, isSuperAdmin: true },
];
let answers;
const onPageChange = vi.fn();
const show = async () => {
  render(<Groups onPageChange={onPageChange} />);
  await screen.findByText('Buyers');
  await act(async () => {});
};
const openGroup = async (name) => {
  fireEvent.click(screen.getByText(name));
  await act(async () => {});
  return within(screen.getByLabelText('gpDetails'));
};
const names = () => screen.getAllByRole('listitem').map((item) => ['Buyers', 'News', 'Old team', 'Community'].find((name) => item.textContent.includes(name)));

beforeEach(async () => {
  allowed = ['contacts:sync', 'contacts:update'];
  answers = { GET_GROUPS: async ({ groupId }) => infos.filter(({ id }) => !groupId || id === groupId), GET_GROUP_PARTICIPANTS: async () => members, OPEN_CHAT: async () => ({}) };
  await switchUserDatabase(`groups-${Math.random()}`);
  vi.spyOn(contactService, 'list').mockResolvedValue(contacts);
  vi.spyOn(whatsappService, 'request').mockImplementation((type, payload) => (answers[type] || (async () => []))(payload));
  vi.spyOn(settingService, 'set').mockImplementation((key, value) => dbUtils.setSetting(key, value));
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true);
  vi.spyOn(syncTime, 'isCloudSyncEnabled').mockResolvedValue(true);
});
afterEach(() => { vi.restoreAllMocks(); notification.showAlert.mockClear(); onPageChange.mockClear(); sessionStorage.clear(); });

it('shows the groups, newest first, without the home of a community and without the picture of a message', async () => {
  await show();
  expect(names()).toEqual(['News', 'Old team', 'Buyers']);
  expect(screen.getByText('gpCount 3/0')).toBeTruthy();
  expect(screen.getByText('gpTypeImage')).toBeTruthy();
  expect(document.body.textContent).not.toContain('/9j/');
  expect(screen.getByText('gpPeople 5 · gpRole_member · gpEveryoneSends')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'gpFilterSend' }));
  expect(names()).toEqual(['Buyers']);
  fireEvent.click(screen.getByRole('button', { name: 'gpFilterAdmin' }));
  expect(screen.getByText('gpEmpty')).toBeTruthy();
});

it('shows tags that were changed in WhatsApp', async () => {
  await show();
  expect(screen.queryByText('Fresh')).toBeNull();
  contactService.list.mockResolvedValue(contacts.map((contact) => (contact.id === '1@g.us' ? { ...contact, customData: { customTags: ['Fresh'] } } : contact)));
  await act(async () => { window.dispatchEvent(new CustomEvent(TAG_LINKS_EVENT, { detail: { content: false } })); });
  expect(screen.queryByText('Fresh')).toBeNull();
  await act(async () => { window.dispatchEvent(new CustomEvent(TAG_LINKS_EVENT, { detail: { content: true } })); });
  expect(await screen.findByText('Fresh')).toBeTruthy();
});

it('still shows the groups when WhatsApp does not answer', async () => {
  answers.GET_GROUPS = async () => { throw new Error('gone'); };
  await show();
  expect(screen.getAllByRole('listitem')).toHaveLength(4);
});

it('syncs a group only after the question, from now on, and stops at once', async () => {
  await show();
  const detail = await openGroup('Buyers');
  fireEvent.click(detail.getByRole('switch'));
  expect(settingService.set).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
  expect(settingService.set).not.toHaveBeenCalled();

  fireEvent.click(detail.getByRole('switch'));
  const before = Math.floor(Date.now() / 1000);
  fireEvent.click(screen.getByRole('button', { name: 'gpAskOk' }));
  await screen.findByText('gpCount 3/1');
  const [key, value] = settingService.set.mock.calls[0];
  expect(key).toBe(groupSyncKey('1@g.us'));
  expect(value.on).toBe(true);
  expect(value.since).toBeGreaterThanOrEqual(before);
  expect(value.since).toBeLessThanOrEqual(before + 5);

  fireEvent.click(detail.getByRole('switch'));
  await screen.findByText('gpCount 3/0');
  expect(settingService.set.mock.calls[1]).toEqual([groupSyncKey('1@g.us'), { on: false }]);
  expect(detail.getByText('gpSyncStopped')).toBeTruthy(); // the older messages are still in the cloud
});

it('says so when the choice is not saved', async () => {
  settingService.set.mockRejectedValue(new Error('full'));
  await show();
  const detail = await openGroup('Buyers');
  fireEvent.click(detail.getByRole('switch'));
  fireEvent.click(screen.getByRole('button', { name: 'gpAskOk' }));
  await waitFor(() => expect(notification.showAlert).toHaveBeenCalledWith(expect.objectContaining({ message: 'gpSyncFailed' })));
  expect(detail.getByRole('switch').getAttribute('aria-checked')).toBe('false');
});

it('leads to the settings while the cloud sync is off', async () => {
  syncTime.isCloudSyncEnabled.mockResolvedValue(false);
  await show();
  const detail = await openGroup('Buyers');
  expect(detail.queryByRole('switch')).toBeNull();
  fireEvent.click(detail.getByRole('button', { name: 'gpToSettings' }));
  expect(onPageChange).toHaveBeenCalledWith('settings');
});

it('without the permission a group can only be switched off', async () => {
  allowed = [];
  await dbUtils.setSetting(groupSyncKey('2@g.us'), { on: true, since: 1_700_000_000 });
  await show();
  expect((await openGroup('Buyers')).queryByText('gpSyncTitle')).toBeNull();
  const detail = await openGroup('News');
  fireEvent.click(detail.getByRole('switch'));
  await screen.findByText('gpCount 3/0');
});

it('does not switch a group on if the permission goes while the question is open', async () => {
  const view = render(<Groups onPageChange={onPageChange} />);
  await screen.findByText('Buyers');
  const detail = await openGroup('Buyers');
  fireEvent.click(detail.getByRole('switch'));
  allowed = ['contacts:update'];
  view.rerender(<Groups onPageChange={onPageChange} />);
  fireEvent.click(screen.getByRole('button', { name: 'gpAskOk' }));
  await act(async () => {});
  expect(settingService.set).not.toHaveBeenCalled();
});

it('offers a bulk message only where the user can send', async () => {
  await show();
  let detail = await openGroup('News');
  expect(detail.queryByRole('button', { name: 'ctAddToBulk' })).toBeNull();
  expect(detail.getByText('gpNoBulk')).toBeTruthy();
  detail = await openGroup('Buyers');
  fireEvent.click(detail.getByRole('button', { name: 'ctAddToBulk' }));
  expect(JSON.parse(sessionStorage.getItem('bulkPreselectContactIds'))).toEqual(['1@g.us']);
  expect(onPageChange).toHaveBeenCalledWith('bulk-message');
});

it('shows a group that the user left without members', async () => {
  await show();
  const detail = await openGroup('Old team');
  expect(detail.getByText('gpLeftHint')).toBeTruthy();
  expect(detail.queryByText('gpMembers')).toBeNull();
  expect(detail.queryByRole('switch')).toBeNull();
  fireEvent.click(detail.getByRole('button', { name: 'gpViewChat' }));
  expect(whatsappService.request).toHaveBeenCalledWith('OPEN_CHAT', { contactId: '3@g.us' });
});

it('marks customers, also behind a hidden ID, and finds members', async () => {
  await show();
  const detail = await openGroup('Buyers');
  expect(detail.getByText('gpMemberSummary 5/2')).toBeTruthy();
  expect(detail.getAllByText('gpCustomer')).toHaveLength(2);
  expect(detail.getByText('gpMe')).toBeTruthy();
  expect(detail.getByText('ctNumberHidden')).toBeTruthy(); // 88@lid
  fireEvent.click(detail.getByLabelText('gpOnlyCustomers'));
  expect(detail.getAllByRole('listitem')).toHaveLength(2);
  fireEvent.change(detail.getByLabelText('gpMemberSearch'), { target: { value: 'nobody' } });
  expect(detail.getByText('gpNoMembers')).toBeTruthy();
});

it('reads the members again after a failure, and ignores the answer for another group', async () => {
  answers.GET_GROUP_PARTICIPANTS = async () => { throw new Error('gone'); };
  await show();
  let detail = await openGroup('Buyers');
  expect(detail.getByText('ctMembersFailed')).toBeTruthy();
  let late;
  answers.GET_GROUP_PARTICIPANTS = () => new Promise((resolve) => { late = resolve; });
  fireEvent.click(detail.getByRole('button', { name: 'ctMembersRetry' }));
  await act(async () => {});
  expect(detail.getByText('gpMembersLoading')).toBeTruthy();
  answers.GET_GROUP_PARTICIPANTS = async () => [members[2]];
  detail = await openGroup('News');
  await act(async () => { late(members); });
  expect(detail.getByText('gpMemberSummary 1/0')).toBeTruthy();
  expect(detail.getByRole('button', { name: 'gpExport' }).disabled).toBe(true);
});

it('exports only customers, after a question', async () => {
  let file;
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn((blob) => { file = blob; return 'blob:x'; }), revokeObjectURL: vi.fn() }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await show();
  const detail = await openGroup('Buyers');
  fireEvent.click(detail.getByRole('button', { name: 'gpExport' }));
  expect(click).not.toHaveBeenCalled();
  expect(screen.getByText('gpExportCount Buyers/2')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'gpExportOk' }));
  expect(click).toHaveBeenCalledTimes(1);
  expect(file.type).toContain('text/csv');
  vi.unstubAllGlobals();
});

it('the file has names, numbers and tags of customers, safe for a spreadsheet', () => {
  const list = withCustomers(members, customersById(contacts));
  expect(customersCsv(list)).toBe([
    'Name,Phone,Tags',
    '"Ann, ""VIP""","+55 1","New; Paid"',
    `"'=1+1","+55 2",""`,
  ].join('\r\n'));
  expect(csvFileName('A/B: "C"', new Date('2026-12-25T10:00:00Z'))).toBe('A B C-2026-12-25.csv');
  expect(filterMembers(list, '55 3', false).map(({ id }) => id)).toEqual(['553@c.us']);
  expect(filterMembers(list, 'ann', false).map(({ id }) => id)).toEqual(['77@lid']);
});

it('a customer keeps the saved number if WhatsApp hides it in the group, and is found by the other ID', () => {
  const list = withCustomers([
    { id: '77@lid', linkedId: '551@c.us', phone: '77', formattedPhone: '+55 ∙∙∙∙∙∙01' },
    { id: '559@c.us', phone: '+55 9 9' },
    { id: '66@lid', phone: '66', formattedPhone: '+55 ∙∙∙∙∙∙02' },
  ], customersById(contacts));
  expect(list.map(({ customer }) => customer?.id)).toEqual(['551@c.us', '99@lid', undefined]);
  expect(customersCsv(list)).not.toContain('∙');
  expect(customersCsv(list)).toContain('"+55 1"');
});

it('says for each group why nothing can be sent there', () => {
  expect([...closedGroupsOf([...infos, { id: '9@g.us', onlyAdminsSend: true, isMember: true, role: 'admin' }, { id: '10@g.us' }])])
    .toEqual([['2@g.us', 'gpAdminsSend'], ['3@g.us', 'gpLeft']]);
});

it('what WhatsApp has not said is neither yes nor no', () => {
  const [unknown] = buildGroups([contacts[0]], [], new Set());
  expect(unknown.canSend).toBeUndefined();
  expect(filterGroups([unknown], 'send', '')).toEqual([]);
  const admin = buildGroups([contacts[1]], [{ ...infos[1], role: 'admin' }], new Set())[0];
  expect(admin.canSend).toBe(true);
  expect(lastMessageOf({ type: 'e2e_notification', body: 'x' })).toEqual({});
});

it('the menu of a group offers no older messages', () => {
  const menuOf = (contact) => {
    const withChat = { ...contact, contactInfo: { ...contact.contactInfo, hasChat: true, preview: { t: 1, type: 'chat', body: 'x' } } };
    const { unmount } = render(<ContactDetail contact={withChat} tagColors={{}} todos={[]} calls={[]} canSyncMessages uploadInfo={{ hasUploads: true }} t={t} />);
    fireEvent.click(screen.getByRole('button', { name: 'ctMoreActions' }));
    const shown = ['ctSyncMessages', 'ctSyncNewOnly'].filter((name) => screen.queryByRole('menuitem', { name }));
    unmount();
    return shown;
  };
  expect(menuOf(contacts[0])).toEqual(['ctSyncNewOnly']);
  expect(menuOf(contacts[4])).toEqual(['ctSyncMessages', 'ctSyncNewOnly']);
});

it('the recipients of a bulk message leave out groups where nothing can be sent', () => {
  const closed = closedGroupsOf(infos);
  const nobody = new Set();
  const all = new Map();
  const people = [];
  const groups = contacts.slice(0, 3);
  const { result } = renderHook(() => useContactFilters(people, groups, 'group', nobody, all, closed));
  expect(result.current.eligible.map(({ id }) => id)).toEqual(['1@g.us']);
  render(<ContactSelectorOriginal picker={result.current} selectedContacts={nobody} setSelectedContacts={vi.fn()} activeTab="group" savedTags={[]} availableTags={[]} />);
  expect(screen.getByRole('checkbox', { name: /News.*gpAdminsSend/ }).disabled).toBe(true);
  expect(screen.getByRole('checkbox', { name: /Old team.*gpLeft/ }).disabled).toBe(true);
  expect(screen.getByRole('checkbox', { name: /Buyers/ }).disabled).toBe(false);
});
