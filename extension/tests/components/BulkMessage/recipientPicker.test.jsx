import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TranslationProvider } from '../../../src/hooks/useTranslation';
import { NotificationProvider } from '../../../src/contexts/NotificationContext';
import BulkMessage from '../../../src/pages/BulkMessage';
import { contactService } from '../../../src/services/contactService';
import { settingService } from '../../../src/services/settingService';
import { messageService } from '../../../src/services/messageService';
import { campaignService } from '../../../src/services/campaignService';
import { customTagService } from '../../../src/services/customTagService';
import whatsappService from '../../../src/services/whatsapp';
import { BULK_PRESELECT_KEY } from '../../../src/pages/Contacts/contactsModel';

const people = Array.from({ length: 23 }, (_, index) => ({
  id: `${index + 1}@${index === 3 ? 'lid' : 'c.us'}`,
  contactInfo: {
    name: `Person ${index + 1}`,
    isContactBlocked: index === 6,
    spam: index === 7,
  },
  customData: { customTags: index === 0 ? ['Client', 'Priority'] : index < 2 ? ['Client'] : [], lastMessageTimestamp: 30 - index },
}));
const team = { id: 'team@g.us', contactInfo: { name: 'Example Team', isGroup: true } };
const button = name => screen.getByRole('button', { name });
const person = n => screen.getByRole('checkbox', { name: new RegExp('^Person ' + n + ' ·') });
const search = value => fireEvent.change(screen.getByRole('searchbox'), { target: { value } });

async function openPicker() {
  render(<TranslationProvider><NotificationProvider><BulkMessage /></NotificationProvider></TranslationProvider>);
  await screen.findByRole('checkbox', { name: /^Person 1 ·/ });
}

describe('bulk recipient picker', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.spyOn(settingService, 'getSetting').mockResolvedValue('en');
    vi.spyOn(contactService, 'list').mockResolvedValue([...people, team, { id: '0@c.us' }]);
    vi.spyOn(whatsappService, 'request').mockResolvedValue([]);
    vi.spyOn(campaignService, 'getCampaigns').mockResolvedValue([]);
    vi.spyOn(messageService, 'list').mockResolvedValue([]);
    vi.spyOn(customTagService, 'migrateFromSettings').mockResolvedValue();
    vi.spyOn(customTagService, 'list').mockResolvedValue([{ name: 'Client' }, { name: 'Priority' }]);
    vi.spyOn(customTagService, 'getColorMap').mockResolvedValue({});
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('preserves both pages during search, offers explicit removal and clears globally', async () => {
    await openPicker();
    expect(button('Filters')).toHaveAttribute('aria-expanded', 'false');
    expect(button('Next')).toBeDisabled();
    expect(button('Clear selection (0)')).toBeDisabled();
    expect(screen.getAllByRole('checkbox')).toHaveLength(20);
    fireEvent.click(person(4));
    fireEvent.click(button('Next page'));
    fireEvent.click(person(22));
    search('no such contact');
    expect(screen.getByText(/no contacts found/i)).toBeVisible();
    expect(button('Select all matches (0)')).toBeDisabled();
    expect(button('Next')).toBeEnabled();
    fireEvent.click(button('Selected (2)'));
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    fireEvent.click(person(22));
    expect(person(4)).toBeChecked();
    fireEvent.click(button('Clear selection (1)'));
    expect(button('Next')).toBeDisabled();
    expect(screen.getByRole('searchbox')).toBeVisible();
    search('');
    expect(person(4)).not.toBeChecked();
  });

  it('lists people without any contact only when asked for, and selects them only then', async () => {
    const member = { id: '99@lid', contactInfo: { name: 'Person 99', hasChat: false }, customData: { customTags: [] } };
    contactService.list.mockResolvedValue([...people, member, team]);
    await openPicker();
    expect(button(/^Personal/)).toHaveTextContent('23');
    fireEvent.click(button('Select all matches (21)'));
    expect(button('Selected (21)')).toBeEnabled();
    expect(screen.getByText('Not listed: people without any contact, mostly members of groups (1).')).toBeVisible();
    fireEvent.click(button('Show them'));
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    fireEvent.click(person(99));
    expect(button('Selected (22)')).toBeEnabled();
    fireEvent.click(button('Back to my contacts'));
    expect(button('1 selected outside results')).toBeVisible();
    fireEvent.click(button('1 selected outside results'));
    fireEvent.click(button('Next page'));
    expect(person(99)).toBeChecked();
  });

  it('lists a person with two saved IDs once, and shows what is read again while the page is open', async () => {
    const twice = { id: '98@lid', contactInfo: { name: 'Person 98', hasChat: true, duplicateIds: ['99@c.us'] }, customData: {} };
    const second = { id: '99@c.us', contactInfo: { name: 'Person 98', hasChat: true }, customData: {} };
    await openPicker();
    contactService.list.mockResolvedValue([...people, twice, second, team]);
    window.dispatchEvent(new Event('contacts:changed'));
    await waitFor(() => expect(button(/^Personal/)).toHaveTextContent('24'));
    search('Person 98');
    expect(screen.getAllByRole('checkbox', { name: /^Person 98 ·/ })).toHaveLength(1);
  });

  it('sends to a person with two saved IDs once, however they were selected', async () => {
    const twice = { id: '98@lid', contactInfo: { name: 'Person 98', hasChat: true, duplicateIds: ['99@c.us'] }, customData: {} };
    const second = { id: '99@c.us', contactInfo: { name: 'Person 99', hasChat: true }, customData: {} };
    contactService.list.mockResolvedValue([...people, twice, second, team]);
    sessionStorage.setItem(BULK_PRESELECT_KEY, JSON.stringify([second.id]));
    await openPicker();
    // The selected ID stands for the person, so nobody is added by "select all".
    await waitFor(() => expect(button('Selected (1)')).toBeEnabled());
    search('Person 9');
    expect(screen.queryByRole('checkbox', { name: /^Person 98 ·/ })).toBeNull();
    expect(person(99)).toBeChecked();
    search('');
    fireEvent.click(button('Select all matches (22)'));
    expect(button('Selected (22)')).toBeEnabled();
    fireEvent.click(button('Clear selection (22)'));
    cleanup();

    sessionStorage.setItem(BULK_PRESELECT_KEY, JSON.stringify([twice.id, second.id]));
    await openPicker();
    await waitFor(() => expect(button('Selected (1)')).toBeEnabled());
    fireEvent.click(button('Selected (1)'));
    fireEvent.click(screen.getByRole('checkbox', { name: /^Person 9[89] ·/ }));
    expect(button('Selected (0)')).toBeDisabled();
  });

  it('does not offer a person whose other ID is spam', async () => {
    const twice = { id: '98@lid', contactInfo: { name: 'Person 98', hasChat: true, duplicateIds: ['99@c.us'] }, customData: {} };
    contactService.list.mockResolvedValue([...people, twice, { id: '99@c.us', contactInfo: { name: 'Person 99', spam: true }, customData: {} }]);
    await openPicker();
    expect(button('Select all matches (21)')).toBeEnabled();
    search('Person 98');
    expect(person(98)).toBeDisabled();
    cleanup();
    // Selected in another place, it has to be removed before sending.
    sessionStorage.setItem(BULK_PRESELECT_KEY, JSON.stringify([twice.id]));
    await openPicker();
    await waitFor(() => expect(button('Selected (1)')).toBeEnabled());
    fireEvent.click(button('Next'));
    fireEvent.change(await screen.findByPlaceholderText('Enter your message here...'), { target: { value: 'Hi' } });
    fireEvent.click(button('Next'));
    expect(await screen.findByText(/must be removed before sending/i)).toBeInTheDocument();
  });

  it('lists a person with two saved IDs once when a tag is chosen, and offers nobody who is blocked with either ID', async () => {
    const contact = (id, name, tags, info) => ({ id, contactInfo: { name, hasChat: true, ...info }, customData: { customTags: tags } });
    contactService.list.mockResolvedValue([...people, team,
      // The tag is on both, on the first or on the second one.
      contact('91@lid', 'Person 91', ['Priority'], { duplicateIds: ['81@c.us'] }), contact('81@c.us', 'Person 81', ['Priority']),
      contact('92@lid', 'Person 92', ['Priority'], { duplicateIds: ['82@c.us'] }), contact('82@c.us', 'Person 82', []),
      contact('93@lid', 'Person 93', [], { duplicateIds: ['83@c.us'] }), contact('83@c.us', 'Person 83', ['Priority']),
      // The other ID is blocked, or this one.
      contact('94@lid', 'Person 94', ['Priority'], { duplicateIds: ['84@c.us'] }), contact('84@c.us', 'Person 84', [], { isContactBlocked: true }),
      contact('95@lid', 'Person 95', ['Priority'], { duplicateIds: ['85@c.us'], isContactBlocked: true }), contact('85@c.us', 'Person 85', ['Priority']),
    ]);
    await openPicker();
    fireEvent.click(button('Filters'));
    fireEvent.click(button(/^Priority/));
    const names = () => screen.getAllByRole('checkbox', { name: /^Person/ }).filter(row => !row.disabled).map(row => row.getAttribute('aria-label').split(' ·')[0]).sort();
    expect(names()).toEqual(['Person 1', 'Person 83', 'Person 91', 'Person 92']);
    expect(person(94)).toBeDisabled();
    expect(person(95)).toBeDisabled();
    fireEvent.click(button('Select all matches (4)'));
    expect(button('Selected (4)')).toBeEnabled();
  });

  it('returns to the previous page after removing the final item on a selected page', async () => {
    await openPicker();
    fireEvent.click(button('Select all matches (21)'));
    fireEvent.click(button('Selected (21)'));
    fireEvent.click(button('Next page'));
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    fireEvent.click(person(23));
    expect(button('Selected (20)')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('checkbox')).toHaveLength(20);
    expect(person(1)).toBeChecked();
    expect(screen.queryByRole('button', { name: 'Next page' })).toBeNull();
  });

  it('adds only eligible filtered matches and keeps recipients from other tabs visible in review', async () => {
    await openPicker();
    expect(person(7)).toBeDisabled();
    expect(person(8)).toBeDisabled();
    fireEvent.click(button('Select all matches (21)'));
    expect(button('Selected (21)')).toBeEnabled();
    fireEvent.click(button('Clear selection (21)'));
    fireEvent.click(button(/^Groups/));
    fireEvent.click(screen.getByRole('checkbox', { name: /Example Team/ }));
    fireEvent.click(button(/^Personal/));
    fireEvent.click(button('Filters'));
    fireEvent.click(button(/^Priority/));
    fireEvent.click(button(/Filters.*1/));
    expect(button(/Filters.*1/)).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    fireEvent.click(button('Select all matches (1)'));
    expect(button('1 selected outside results')).toBeVisible();
    fireEvent.click(button('Selected (2)'));
    expect(person(1)).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Example Team/ })).toBeChecked();
    fireEvent.click(button('Next'));
    fireEvent.click(button('Back'));
    expect(button('Selected (2)')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(person(1));
    fireEvent.click(screen.getByRole('checkbox', { name: /Example Team/ }));
    expect(button('Next')).toBeDisabled();
    expect(button('Selected (0)')).toHaveAttribute('aria-pressed', 'false');
  });

  it('preserves handoffs and manual entries, and keeps the manual draft across tabs', async () => {
    sessionStorage.setItem(BULK_PRESELECT_KEY, JSON.stringify([people[0].id, team.id]));
    vi.spyOn(contactService, 'create').mockImplementation(async contact => contact);
    await openPicker();
    expect(button('Selected (2)')).toBeEnabled();
    fireEvent.click(button('Manual'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '12025550123' } });
    fireEvent.click(button(/^Groups/));
    fireEvent.click(button('Manual'));
    expect(screen.getByRole('textbox')).toHaveValue('12025550123');
    fireEvent.click(button(/add.*select/i));
    await waitFor(() => expect(button('Selected (3)')).toBeEnabled());
    fireEvent.click(button('Selected (3)'));
    expect(screen.getByRole('checkbox', { name: /12025550123.*Manual\/imported.*Deselect/ })).toBeChecked();
    fireEvent.click(button('Clear selection (3)'));
    fireEvent.click(button(/^Personal/));
    search('12025550123');
    expect(screen.getByRole('checkbox', { name: /12025550123/ })).not.toBeChecked();
    expect(button('Next')).toBeDisabled();
  });
});
