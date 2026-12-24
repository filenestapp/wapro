import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import Contacts from '../../src/pages/Contacts';
import { CONTACTS_CHANGED_EVENT } from '../../src/services/sync/contactSyncManager';
import { contactService } from '../../src/services/contactService';

const t = key => key;
const notification = { showAlert: vi.fn(), showConfirm: vi.fn() };
vi.mock('../../src/hooks/useTranslation', () => ({ useTranslation: () => ({ t }) }));
vi.mock('../../src/contexts/NotificationContext', () => ({ useNotification: () => notification }));
vi.mock('../../src/contexts/ExtensionPermissionContext', () => ({ useExtensionPermissions: () => ({ hasOperation: () => true }) }));
vi.mock('../../src/components/ui/LanguageSelector', () => ({ default: () => null }));
vi.mock('../../src/components/ui/ActionsSelector', () => ({ default: () => null }));

const id = '6580001111@c.us';
// The stored contact has what the sync brought from the portal. The chat still has the older one.
const stored = { id, contactInfo: { id, name: 'Ann', serverName: 'Personal' }, customData: { customTags: ['Old', 'Portal'], notes: 'By the team' } };
const inChat = { customTags: ['Old'], notes: 'Old note' };
let before;

beforeEach(() => {
  vi.restoreAllMocks();
  delete window.__pendingContactSettings;
  before = JSON.stringify(stored);
  vi.spyOn(contactService, 'list').mockResolvedValue([stored]);
  vi.spyOn(contactService, 'get').mockResolvedValue(stored);
  vi.spyOn(contactService, 'updateCustomData').mockResolvedValue(undefined);
});

it.each([
  ['while the page is open', async () => {
    render(<Contacts />);
    await waitFor(() => expect(contactService.list).toHaveBeenCalled());
    await act(async () => { window.dispatchEvent(new CustomEvent('openContactSettings', { detail: { contactId: id, customData: inChat } })); });
  }],
  ['before the page is open', async () => {
    window.__pendingContactSettings = { contactId: id, customData: inChat };
    render(<Contacts />);
  }],
])('the window opened from a chat %s shows and changes the stored contact', async (_, open) => {
  await open();
  const notes = await screen.findByPlaceholderText('enterNotes');
  expect(notes.value).toBe('By the team');
  expect(window.__pendingContactSettings).toBeUndefined();
  fireEvent.change(notes, { target: { value: 'Mine' } });
  fireEvent.click(screen.getByRole('button', { name: 'save' }));
  await waitFor(() => expect(contactService.updateCustomData).toHaveBeenCalled());
  expect(contactService.updateCustomData.mock.calls.map(([, fields]) => fields)).toEqual([{ notes: 'Mine' }]);
  expect(JSON.stringify(stored)).toBe(before); // it is the one in the cache
});

it.each(['the row', 'the details'])('the window opened from %s changes the stored contact, not the older one on the page', async place => {
  const old = { ...stored, customData: { customTags: ['Old'], notes: 'Old note' } };
  contactService.list.mockResolvedValue([old]);
  render(<Contacts />);
  const row = await screen.findByText('Ann');
  if (place === 'the details') fireEvent.click(row);
  fireEvent.click(await screen.findByRole('button', { name: place === 'the row' ? 'ctEditDetails' : 'ctEditTags' }));
  expect((await screen.findByPlaceholderText('enterNotes')).value).toBe('By the team');
});

it('the page shows what a sync brings', async () => {
  contactService.list.mockResolvedValue([]);
  render(<Contacts />);
  await act(async () => {});
  expect(screen.queryByText('Ann')).toBeNull();
  contactService.list.mockResolvedValue([stored]);
  act(() => { window.dispatchEvent(new CustomEvent(CONTACTS_CHANGED_EVENT)); });
  expect(await screen.findByText('Ann')).toBeTruthy();
});
