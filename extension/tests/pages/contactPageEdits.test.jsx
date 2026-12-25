import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ContactModal from '../../src/pages/Contacts/components/ContactModal';
import { replaceTag } from '../../src/pages/Contacts/utils/editContact';
import { useBatchOperations } from '../../src/pages/Contacts/hooks/useBatchOperations';
import { useCsvOperations } from '../../src/pages/Contacts/hooks/useCsvOperations';

vi.mock('../../src/hooks/useTranslation', () => ({ useTranslation: () => ({ t: key => key }) }));
vi.mock('../../src/components/ui/LanguageSelector', () => ({ default: () => null }));
vi.mock('../../src/components/ui/ActionsSelector', () => ({ default: () => null }));

const id = '6580001111@c.us';
const contactInfo = { id, name: 'Ann', phone: '6580001111' };
// The page was opened before the sync brought what the team changed in the portal.
const onPage = { id, contactInfo, customData: { customTags: ['Old'], notes: 'Old note', email: 'ann@example.com' } };
let stored;
let sent;
const contactService = {
  notImported: () => [],
  get: async key => stored[key] ?? null,
  list: async () => Object.values(stored),
  refresh: vi.fn(),
  create: vi.fn(async contact => { stored[contact.id] = contact; }),
  updateCustomData: vi.fn(async (key, fields) => {
    sent.push(fields);
    stored[key] = { ...stored[key], customData: { ...stored[key].customData, ...fields } };
  }),
};
const t = key => key;

beforeEach(() => {
  vi.clearAllMocks();
  sent = [];
  stored = { [id]: { id, contactInfo, customData: { customTags: ['Old', 'Portal'], notes: 'By the team', email: 'ann@example.com' } } };
});

const batch = async (mode, tags) => {
  const { result } = renderHook(() => useBatchOperations([onPage], contactService, vi.fn(), vi.fn(), t));
  act(() => { result.current.setBatchOperationMode(mode); result.current.setBatchSelectedTags(tags); });
  await act(() => result.current.executeBatchTagOperation(new Set([id])));
};

it('changing the tags of several contacts sends only tags, starting from the present ones', async () => {
  await batch('add', ['VIP']);
  await batch('remove', ['Old']);
  expect(sent).toEqual([{ customTags: ['Old', 'Portal', 'VIP'] }, { customTags: ['Portal', 'VIP'] }]);
});

it('a contact that the sync removed meanwhile is added again with the new tag only', async () => {
  stored = {};
  await batch('add', ['VIP']);
  expect(contactService.create).toHaveBeenCalledOnce();
  expect(stored[id].customData).toMatchObject({ customTags: ['VIP'], notes: '' });
});

it('renaming a tag starts from the present tags and never brings back a deleted contact', async () => {
  const gone = '6580002222@c.us';
  const list = [...Object.values(stored), { id: gone, customData: { customTags: ['Old'] } }];
  const update = await replaceTag({ ...contactService, list: async () => list }, 'Old', 'New');
  expect(sent).toEqual([{ customTags: ['New', 'Portal'] }]);
  expect(contactService.create).not.toHaveBeenCalled();
  // It can also be deleted in the cloud only.
  expect(contactService.updateCustomData.mock.calls[0][2]).toEqual({ keepDeleted: true });
  expect(update([onPage])[0].customData).toEqual({ ...onPage.customData, customTags: ['New'] });
});

it('a CSV file changes only the columns that have a value', async () => {
  const { result } = renderHook(() => useCsvOperations([onPage], contactService, vi.fn(), vi.fn(), t));
  const file = new File([`Name,Phone,Email,Link ID,Tags,Birthday,Notes,WhatsApp ID\nAnn,6580001111,new@example.com,,,,,${id}`], 'a.csv', { type: 'text/csv' });
  act(() => result.current.handleCsvUpload({ target: { files: [file], value: '' } }));
  await waitFor(() => expect(result.current.showCsvConfirm).toBe(true));
  await act(() => result.current.confirmCsvUpload());
  expect(sent).toEqual([{ email: 'new@example.com' }]);
});

const open = (contact, customTags = ['Old', 'VIP']) => {
  const showAlert = vi.fn();
  const onSave = vi.fn();
  render(<ContactModal contact={contact} customTags={customTags} contactService={contactService} showAlert={showAlert} onClose={vi.fn()} onSave={onSave} />);
  return { showAlert, onSave };
};
const type = (placeholder, value) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });

it('the form sends only what was changed in it', async () => {
  const { onSave } = open(onPage);
  type('enterEmail', '');
  fireEvent.click(screen.getByRole('button', { name: 'VIP' }));
  fireEvent.click(screen.getByRole('button', { name: 'Old' }));
  fireEvent.click(screen.getByRole('button', { name: 'save' }));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  expect(Object.assign({}, ...sent)).toEqual({ email: '', customTags: ['Portal', 'VIP'] });
  expect(stored[id].customData.notes).toBe('By the team');
});

it('a tag with a comma in its name stays one tag', async () => {
  stored[id].customData.customTags = ['Old', 'Big, loyal'];
  const { onSave } = open({ ...onPage, customData: { ...onPage.customData, customTags: ['Old', 'Big, loyal'] } }, ['Old', 'Big, loyal']);
  fireEvent.click(screen.getByRole('button', { name: 'Old' }));
  fireEvent.click(screen.getByRole('button', { name: 'save' }));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  expect(sent).toEqual([{ customTags: ['Big, loyal'] }]);
});

it('saving the form without a change sends nothing', async () => {
  const { onSave } = open(onPage);
  fireEvent.click(screen.getByRole('button', { name: 'save' }));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  expect(sent).toEqual([]);
});

it.each([[false, 'refused'], [true, 'added']])('adding a contact that is here, deleted in the cloud: %s, is %s', async gone => {
  contactService.refresh.mockImplementation(async key => { if (gone) delete stored[key]; });
  const { showAlert, onSave } = open(null);
  type('enterContactName', 'Anna');
  type('enterPhoneNumber', '+65 8000 1111');
  type('enterNotes', 'New');
  fireEvent.click(screen.getByRole('button', { name: 'Old' }));
  fireEvent.click(screen.getByRole('button', { name: 'save' }));
  await waitFor(() => expect(gone ? onSave : showAlert).toHaveBeenCalled());
  expect(contactService.refresh).toHaveBeenCalledWith(id);
  if (gone) {
    expect(stored[id]).toMatchObject({ contactInfo: { name: 'Anna', isManual: true }, customData: { notes: 'New', customTags: ['Old'] } });
  } else {
    expect(showAlert.mock.calls[0][0].message).toBe('contactAlreadyExists');
    expect(contactService.create).not.toHaveBeenCalled();
    expect(stored[id].customData.notes).toBe('By the team');
  }
});

describe('a person who is only here because WhatsApp reported them', () => {
  const reported = { id, contactInfo: { ...contactInfo, name: '', hasChat: false }, customData: {} };
  beforeEach(() => { stored = { [id]: reported }; contactService.refresh.mockReset(); });

  it('can be added with the form', async () => {
    const { onSave } = open(null);
    type('enterContactName', 'Anna');
    type('enterPhoneNumber', '+65 8000 1111');
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(contactService.create.mock.calls[0][0]).toMatchObject({ id, contactInfo: { name: 'Anna', isManual: true } });
  });

  it.each([['saved', [reported], []], ['not imported', [], [reported]]])('is added by a CSV file that has only the name and the number: %s', async (_name, saved, left) => {
    const { result } = renderHook(() => useCsvOperations(saved, { ...contactService, notImported: () => left }, vi.fn(), vi.fn(), t));
    const file = new File(['Name,Phone\nAnna,6580001111'], 'a.csv', { type: 'text/csv' });
    act(() => result.current.handleCsvUpload({ target: { files: [file], value: '' } }));
    await waitFor(() => expect(result.current.showCsvConfirm).toBe(true));
    await act(() => result.current.confirmCsvUpload());
    expect(contactService.create.mock.calls[0][0]).toEqual({ id, contactInfo: { ...reported.contactInfo, name: 'Anna', formattedName: 'Anna', isManual: true }, customData: {} });
  });
});
