import React from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TranslationProvider } from '../../../src/hooks/useTranslation';
import { NotificationProvider } from '../../../src/contexts/NotificationContext';
import { ExtensionPermissionProvider } from '../../../src/contexts/ExtensionPermissionContext';
import BulkMessage from '../../../src/pages/BulkMessage';
import { authService } from '../../../src/services/authService';
import { contactService } from '../../../src/services/contactService';
import { CampaignRun } from '../../../src/services/campaignRun';
import { mayUploadFiles, uploadAndStoreMedia } from '../../../src/services/mediaService';
import { uploadsBulkMedia } from '../../../src/services/bulkTier';
import { latestPausedCampaign } from '../../../src/services/deletedCampaign';
import whatsappService from '../../../src/services/whatsapp';
import { closeAllDatabases, db, initializeDatabase } from '../../../src/utils/database';
import { invalidateContactCache } from '../../../src/utils/database/contactCache';
import { BULK_PRESELECT_KEY } from '../../../src/pages/Contacts/contactsModel';
import en from '../../../src/i18n/locales/en/csv';

const page = vi.hoisted(() => ({ send: null }));
// Only the function that the page gives to the CSV hook.
vi.mock('../../../src/pages/BulkMessage/hooks/useCsvOperations', async original => {
  const module = await original();
  return { ...module, useCsvOperations: (...args) => { page.send = args[10]; return module.useCsvOperations(...args); } };
});
vi.mock('../../../src/services/bulkTier', async original => ({ ...await original(), uploadsBulkMedia: vi.fn(() => false) }));
vi.mock('../../../src/services/mediaService', async original => ({
  ...await original(), mayUploadFiles: vi.fn(async () => false), uploadAndStoreMedia: vi.fn(async () => [{ file: { id: 'f', url: 'https://files.example/a.png' } }]),
}));
vi.mock('../../../src/services/deletedCampaign', async original => {
  const module = await original();
  return { ...module, latestPausedCampaign: vi.fn(module.latestPausedCampaign) };
});

const contact = { id: '12025550101@c.us', contactInfo: { id: '12025550101@c.us', name: 'Ana' }, customData: {} };
const campaign = { id: 'c', name: 'Offer', contactIds: [contact.id], messageContent: 'Hello', messageId: null };
let databases = 0;
const open = async () => {
  render(<ExtensionPermissionProvider pagePermissions={{}} operationPermissions={{ 'bulk-message:send': true }}>
    <TranslationProvider><NotificationProvider><BulkMessage /></NotificationProvider></TranslationProvider>
  </ExtensionPermissionProvider>);
  await waitFor(() => expect(page.send).toBeTruthy());
};

beforeEach(async () => {
  page.send = null;
  await initializeDatabase(`send-once-page-${databases++}`);
  await db.settings.bulkPut([{ key: 'cloudSyncEnabled', value: false }, { key: 'language', value: 'en' }]);
  await db.contacts.add(contact);
  invalidateContactCache();
  const state = authService.getState();
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, lastPermissions: { operations: { 'bulk-message:send': true } } }));
  vi.spyOn(contactService, 'get').mockResolvedValue(contact);
  vi.spyOn(whatsappService, 'request').mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
afterAll(() => closeAllDatabases());

it.each([
  ['text', ['Hi', 'text', null, null, null]],
  ['list', [null, 'list', null, { buttonText: 'B', description: 'D', title: '', footer: '', sections: [{ title: '', rows: [{ title: 'R' }] }] }, null]],
  ['event', [null, 'event', null, null, { name: 'N', description: 'D', startTime: '2030-01-01T10:00' }]],
  ['media', ['Hi', 'media', { name: 'a', type: 'image/png', data: 'data:image/png;base64,AA==' }, null, null]],
])('a CSV %s goes to WhatsApp only after it was taken', async (_, args) => {
  await open();
  whatsappService.request.mockClear();
  await expect(page.send(contact, ...args, async () => { throw new Error('Not taken'); })).rejects.toThrow('Not taken');
  expect(whatsappService.request).not.toHaveBeenCalled();
  whatsappService.request.mockResolvedValue({ messageSendResult: 'OK' });
  const take = vi.fn(async () => {});
  await page.send(contact, ...args, take);
  expect(take).toHaveBeenCalledTimes(1);
  expect(whatsappService.request).toHaveBeenCalledTimes(1);
});

it('a CSV message has what only the other ID of the person has, and is not sent if that one is blocked', async () => {
  const other = { id: '9@lid', contactInfo: { id: '9@lid', name: 'Ana', duplicateIds: [contact.id], hasChat: true }, customData: { email: 'ana@example.com' } };
  await db.contacts.add(other);
  contactService.get.mockImplementation(id => db.contacts.get(id));
  invalidateContactCache();
  await open();
  await screen.findByRole('checkbox', { name: /Ana/ });
  whatsappService.request.mockClear();
  whatsappService.request.mockResolvedValue({ messageSendResult: 'OK' });
  await page.send(contact, '{email}', 'text', null, null, null, async () => {});
  expect(whatsappService.request).toHaveBeenCalledWith('SEND_MESSAGE', { contactId: contact.id, message: 'ana@example.com' });
  await db.contacts.update(other.id, { 'contactInfo.isContactBlocked': true });
  invalidateContactCache();
  whatsappService.request.mockClear();
  // Also before the page has read the contacts again.
  await expect(page.send(contact, 'Hi', 'text', null, null, null, async () => {})).rejects.toThrow();
  window.dispatchEvent(new Event('contacts:changed'));
  await waitFor(() => expect(screen.getByRole('checkbox', { name: /Ana/ })).toBeDisabled());
  await expect(page.send(contact, 'Hi', 'text', null, null, null, async () => {})).rejects.toThrow();
  expect(whatsappService.request).not.toHaveBeenCalledWith('SEND_MESSAGE', expect.anything());
});

it.each([[true, true], [true, false], [false, true]])('uploads the files of a bulk message only if the plan has it (%s) and Cloud Sync is on (%s)', async (inPlan, isOn) => {
  uploadsBulkMedia.mockReturnValue(inPlan);
  mayUploadFiles.mockResolvedValue(isOn);
  uploadAndStoreMedia.mockClear();
  sessionStorage.setItem(BULK_PRESELECT_KEY, JSON.stringify([contact.id]));
  await db.contacts.update(contact.id, { 'contactInfo.hasChat': true, 'contactInfo.isMyContact': true, 'contactInfo.preview': { id: 'm', t: 1 } });
  invalidateContactCache();
  await open();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Selected (1)' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.change(await screen.findByPlaceholderText('Enter your message here...'), { target: { value: 'Hi' } });
  const input = document.querySelector('input[type=file]:not([accept=".csv"])');
  fireEvent.change(input, { target: { files: [new File(['a'], 'a.png', { type: 'image/png' })] } });
  await screen.findAllByText(/a\.png/);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  const created = vi.spyOn(CampaignRun, 'create').mockRejectedValue(new Error('Enough'));
  fireEvent.click(await screen.findByRole('button', { name: /^Start sending/i }));
  await waitFor(() => expect(created).toHaveBeenCalled());
  expect(created.mock.calls[0][0].contactIds).toEqual([contact.id]);
  expect(uploadAndStoreMedia).toHaveBeenCalledTimes(inPlan && isOn ? 1 : 0);
  expect(created.mock.calls[0][0].messageMedia[0].data).toMatch(inPlan && isOn ? /^https:/ : /^data:/);
});

describe('a group where only admins can send', () => {
  const group = { id: '1@g.us', contactInfo: { id: '1@g.us', name: 'News', isGroup: true, hasChat: true }, customData: {} };
  const member = { id: group.id, isMember: true, role: 'member', onlyAdminsSend: true };
  const admin = { ...member, role: 'admin' };
  const refusal = /Remove the groups where you cannot send first: News/;
  const send = () => fireEvent.click(screen.getByRole('button', { name: /^Start sending/i }));
  let answer;
  let created;

  beforeEach(async () => {
    await db.contacts.add(group);
    invalidateContactCache();
    contactService.get.mockResolvedValue(group);
    answer = async () => [member];
    whatsappService.request.mockImplementation(async type => (type === 'GET_GROUPS' ? answer() : []));
    sessionStorage.setItem(BULK_PRESELECT_KEY, JSON.stringify([group.id]));
    created = vi.spyOn(CampaignRun, 'create').mockRejectedValue(new Error('Enough'));
    await open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Selected (1)' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.change(await screen.findByPlaceholderText('Enter your message here...'), { target: { value: 'Hi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('button', { name: /^Start sending/i });
  });
  afterEach(() => vi.useRealTimers());

  it('is refused only after WhatsApp was asked once more', async () => {
    send();
    await screen.findByText(refusal);
    expect(created).not.toHaveBeenCalled();
    answer = async () => [admin];
    send();
    await waitFor(() => expect(created).toHaveBeenCalled());
    expect(created.mock.calls[0][0].contactIds).toEqual([group.id]);
  });

  it('is refused after ten seconds without an answer', async () => {
    answer = () => new Promise(() => {});
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    send();
    await act(() => vi.advanceTimersByTimeAsync(9_900));
    expect(screen.queryByText(refusal)).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(screen.getByText(refusal)).toBeInTheDocument();
    expect(created).not.toHaveBeenCalled();
  });

  it('is asked about and sent to once, however often the button is pressed', async () => {
    let say;
    answer = vi.fn(() => new Promise(resolve => { say = resolve; }));
    send();
    send();
    await waitFor(() => expect(answer).toHaveBeenCalled());
    send();
    expect(answer).toHaveBeenCalledTimes(1);
    await act(async () => say([admin]));
    await waitFor(() => expect(created).toHaveBeenCalled());
    await act(async () => {});
    expect(created).toHaveBeenCalledTimes(1);
  });

  it('is sent to once if the answer to an earlier click comes while a later one waits', async () => {
    const say = [];
    answer = () => new Promise(resolve => { say.push(resolve); });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    send();
    await act(() => vi.advanceTimersByTimeAsync(10_100));
    expect(screen.getByText(refusal)).toBeInTheDocument();
    send();
    await act(async () => say[0]([admin])); // now the page knows that the group is open
    send();
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(created).not.toHaveBeenCalled(); // the second click still waits
    await act(async () => say[1]([admin]));
    await act(() => vi.advanceTimersByTimeAsync(10));
    vi.useRealTimers();
    await waitFor(() => expect(created).toHaveBeenCalled());
    await act(async () => {});
    expect(created).toHaveBeenCalledTimes(1);
  });

  it('gets nothing if the message was changed while WhatsApp was asked', async () => {
    let say;
    answer = () => new Promise(resolve => { say = resolve; });
    send();
    await waitFor(() => expect(say).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    fireEvent.change(await screen.findByPlaceholderText('Enter your message here...'), { target: { value: 'Hi all' } });
    await act(async () => say([admin]));
    await screen.findByText(/Nothing was sent, because the recipients or the message changed/);
    expect(created).not.toHaveBeenCalled();
  });
});

it('pauses the interrupted campaign of this device, and not the one of another device', async () => {
  await db.campaigns.bulkAdd([{ ...campaign, status: 'running', runId: 'closed' }, { ...campaign, id: 'other', status: 'running' }]);
  await open();
  await waitFor(async () => expect((await db.campaigns.get('c')).status).toBe('paused'));
  await screen.findByText('ID: c');
  expect((await db.campaigns.get('other')).status).toBe('running');
});

it('asks for the newest state before it goes on, and does not go on without it', async () => {
  await db.campaigns.add({ ...campaign, status: 'paused' });
  await open();
  await screen.findByText('ID: c');
  latestPausedCampaign.mockRejectedValueOnce(new Error('No answer'));
  fireEvent.click(screen.getByRole('button', { name: /resume/i }));
  await screen.findByText(en.campaignCloudUnavailable);
  expect((await db.campaigns.get('c')).status).toBe('paused');
  latestPausedCampaign.mockImplementationOnce(async id => ({ campaign: await db.campaigns.get(id), isElsewhere: true }));
  fireEvent.click(screen.getByRole('button', { name: /resume/i }));
  await screen.findByText(en.campaignSentElsewhere);
  // It can still be cancelled here.
  expect(screen.getByText('ID: c')).toBeInTheDocument();
  expect(whatsappService.request).not.toHaveBeenCalledWith('SEND_MESSAGE', expect.anything());
});

it.each([
  ['completed', en.campaignFinishedElsewhere], ['cancelled', en.campaignCancelledElsewhere], [null, en.campaignDeletedStopped],
])('says why the card of a campaign that is %s elsewhere disappears', async (status, text) => {
  await db.campaigns.add({ ...campaign, status: 'paused' });
  await open();
  await screen.findByText('ID: c');
  latestPausedCampaign.mockImplementationOnce(async id => {
    if (status) await db.campaigns.update(id, { status }); else await db.campaigns.delete(id);
    return { campaign: await db.campaigns.get(id) ?? null, isElsewhere: false };
  });
  fireEvent.click(screen.getByRole('button', { name: /resume/i }));
  await screen.findByText(text);
  await waitFor(() => expect(screen.queryByText('ID: c')).toBeNull());
});

it('goes on after one more message without an answer only, also when the campaign is charged now', async () => {
  const others = ['12025550102@c.us', '12025550103@c.us'];
  await db.contacts.bulkAdd(others.map(id => ({ ...contact, id })));
  await db.campaigns.add({ ...campaign, contactIds: [contact.id, ...others], status: 'paused', failureReason: 'WHATSAPP_NOT_ANSWERING' });
  await open();
  await screen.findByText('ID: c');
  whatsappService.request.mockClear();
  whatsappService.request.mockImplementation(async type => { if (type === 'SEND_MESSAGE') throw new Error('Request timeout'); return []; });
  fireEvent.click(screen.getByRole('button', { name: /resume/i }));
  await waitFor(async () => expect(await db.campaigns.get('c')).toMatchObject({ status: 'paused', failedCount: 1 }));
  expect(whatsappService.request.mock.calls.filter(([type]) => type === 'SEND_MESSAGE')).toHaveLength(1);
  // The case is only tested if it was charged.
  expect((await db.campaigns.get('c')).guestChargedOn).toBeTruthy();
});

it('does not take a campaign that is cancelled right before it goes on', async () => {
  await db.campaigns.add({ ...campaign, status: 'paused' });
  await open();
  await screen.findByText('ID: c');
  // No reason, so nothing about an answer of WhatsApp.
  expect(screen.queryByText(en.campaignNoAnswer)).toBeNull();
  whatsappService.request.mockClear();
  const { claim } = CampaignRun.prototype;
  const claimed = vi.spyOn(CampaignRun.prototype, 'claim').mockImplementation(async function (change) {
    await db.campaigns.update('c', { status: 'cancelled' });
    return claim.call(this, change);
  });
  fireEvent.click(screen.getByRole('button', { name: /resume/i }));
  await waitFor(() => expect(claimed).toHaveBeenCalled());
  await claimed.mock.results[0].value;
  expect((await db.campaigns.get('c')).status).toBe('cancelled');
  expect(whatsappService.request).not.toHaveBeenCalledWith('SEND_MESSAGE', expect.anything());
});

it.each([['WHATSAPP_NOT_ANSWERING', en.campaignNoAnswer], ['DEVICE_OFFLINE', en.campaignOffline]])('shows why it is paused: %s', async (failureReason, text) => {
  await db.campaigns.add({ ...campaign, status: 'paused', failureReason });
  await open();
  await screen.findByText(text);
});

it('does not go on without a connection', async () => {
  await db.campaigns.add({ ...campaign, status: 'paused' });
  await open();
  await screen.findByText('ID: c');
  latestPausedCampaign.mockClear();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: /resume/i }));
  await screen.findByText(en.campaignOffline);
  expect(latestPausedCampaign).not.toHaveBeenCalled();
});

it('warns at the end that a message without an answer may have arrived', async () => {
  await db.campaigns.add({ ...campaign, status: 'paused' });
  await open();
  await screen.findByText('ID: c');
  whatsappService.request.mockImplementation(async type => { if (type === 'SEND_MESSAGE') throw new Error('Request timeout'); return []; });
  fireEvent.click(screen.getByRole('button', { name: /resume/i }));
  await screen.findByText(`Campaign completed. 0 messages sent successfully, 0 failed. ${en.campaignUnconfirmed.replace('{count}', 1)}`);
});
