import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { beforeEach, expect, it, vi } from 'vitest';
import TagManager from '../../src/pages/Contacts/components/TagManager';
import { useCustomTags } from '../../src/pages/Contacts/hooks/useCustomTags';
import { TagLinkError, tagLinks } from '../../src/services/tagLinks';
import { TAG_LINKS_EVENT } from '../../src/services/tagLinks/keys';

const t = (key, vars) => (vars ? `${key} ${Object.values(vars).join()}` : key);
vi.mock('../../src/hooks/useTranslation', () => ({ useTranslation: () => ({ t }) }));
let tags;
let view;
vi.mock('../../src/services/customTagService', () => ({
  customTagService: {
    migrateFromSettings: async () => {},
    list: async () => tags,
    create: vi.fn(async ({ name }) => ({ id: name, name })),
    setColor: vi.fn(),
  },
}));

const contacts = [{ id: 'a', contactInfo: { name: 'Ann' }, customData: { customTags: ['VIP'] } }, { id: 'b', customData: { customTags: ['VIP', 'Lead'] } }];
const showAlert = vi.fn();
const setContacts = vi.fn();
let filter;
const Page = ({ canEdit = true }) => {
  const page = useCustomTags(setContacts, showAlert, t);
  React.useEffect(() => { page.loadCustomTags(); }, []);
  filter = page;
  return (
    <TagManager tags={page.tags} contacts={contacts} links={page.links} canEdit={canEdit} onAdd={page.addTag} onRename={page.renameTag}
      onColor={page.setTagColor} onLink={page.setTagLinked} onAnswer={page.answerRemoval} onDelete={page.deleteTag} />
  );
};
const open = async (props) => {
  render(<Page {...props} />);
  await screen.findByText('VIP');
};
const row = name => screen.getByText(name).closest('li');

beforeEach(() => {
  vi.restoreAllMocks();
  showAlert.mockClear();
  setContacts.mockClear();
  tags = [{ id: 't1', name: 'VIP', color: '#ff0000' }, { id: 't2', name: 'Lead' }];
  view = { isKnown: true, isEditable: true, links: { t1: { on: true, removed: [], untagged: [], isRefused: false } } };
  vi.spyOn(tagLinks, 'getView').mockImplementation(() => view);
});

it('shows each tag with its people and whether it is also in WhatsApp', async () => {
  await open();
  expect(row('VIP')).toHaveTextContent('2');
  expect(within(row('VIP')).getByRole('switch')).toBeChecked();
  expect(within(row('Lead')).getByRole('switch')).not.toBeChecked();
});

it('the filter follows a tag that got another name in WhatsApp, and ends with it', async () => {
  await open();
  act(() => filter.setSelectedTag('VIP'));
  const change = () => act(async () => { window.dispatchEvent(new CustomEvent(TAG_LINKS_EVENT, { detail: { content: true } })); });
  tags = [{ id: 't1', name: 'Gold' }, tags[1]];
  await change();
  expect(filter.selectedTag).toBe('Gold');
  tags = [tags[1]];
  await change();
  expect(filter.selectedTag).toBeNull();
});

it('switches a tag on, and says why it did not work', async () => {
  const setLinked = vi.spyOn(tagLinks, 'setLinked').mockRejectedValue(new TagLinkError('full'));
  await open();
  fireEvent.click(within(row('Lead')).getByRole('switch'));
  await waitFor(() => expect(showAlert).toHaveBeenCalled());
  expect(setLinked).toHaveBeenCalledWith(tags[1], true, undefined);
  expect(showAlert.mock.calls[0][0].message).toBe('ctTagLinkFull');
  // What changes in the background shows at once.
  view = { ...view, links: { ...view.links, t2: { on: true, removed: [], untagged: [], isRefused: true, unknownChats: 2, noChat: 3 } } };
  act(() => { window.dispatchEvent(new CustomEvent(TAG_LINKS_EVENT, { detail: { content: false } })); });
  expect(within(row('Lead')).getByRole('switch')).toBeChecked();
  expect(row('Lead')).toHaveTextContent('ctTagRefused');
  expect(row('Lead')).toHaveTextContent('ctTagUnknownChats 2');
  expect(row('Lead')).toHaveTextContent('ctTagNoChat 3');
});

it('cannot be switched on where WhatsApp has no labels to change, but off', async () => {
  view = { ...view, isEditable: false };
  await open();
  expect(within(row('Lead')).getByRole('switch')).toBeDisabled();
  expect(within(row('VIP')).getByRole('switch')).toBeEnabled();
  expect(screen.getByText('ctTagLinkNotEditable')).toBeVisible();
});

it('renames a tag and keeps the text when the name is taken', async () => {
  const update = list => list;
  const rename = vi.spyOn(tagLinks, 'rename').mockRejectedValueOnce(new TagLinkError('nameTaken')).mockResolvedValue(update);
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'ctRenameTag VIP' }));
  const input = screen.getByRole('textbox', { name: 'ctRenameTag VIP' });
  fireEvent.change(input, { target: { value: ' Lead ' } });
  fireEvent.submit(input);
  await waitFor(() => expect(showAlert.mock.calls[0]?.[0].message).toBe('ctTagLinkNameTaken'));
  expect(input).toHaveValue(' Lead ');
  await waitFor(() => expect(input).toBeEnabled());
  fireEvent.change(input, { target: { value: 'Gold' } });
  fireEvent.submit(input);
  expect(await screen.findByText('Gold')).toBeVisible();
  expect(rename).toHaveBeenLastCalledWith(tags[0], 'Gold');
  expect(setContacts).toHaveBeenCalledWith(update);
});

it('asks before deleting, and deletes the label only when that was chosen', async () => {
  const remove = vi.spyOn(tagLinks, 'remove').mockResolvedValue({ update: list => list, isLabelLeft: true });
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'ctDeleteTag Lead' }));
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'delete' }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith(tags[1], false));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'ctDeleteTag VIP' }));
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'delete' }));
  await waitFor(() => expect(remove).toHaveBeenLastCalledWith(tags[0], true));
  await waitFor(() => expect(showAlert.mock.calls.at(-1)?.[0].message).toBe('ctLabelLeft'));
  await waitFor(() => expect(screen.queryByText('VIP')).toBeNull());
});

it('says why the switches cannot be used', async () => {
  view = { isKnown: false, isEditable: false, links: {} };
  await open();
  expect(screen.getByRole('status')).toHaveTextContent('ctTagLinkWaiting');
  view = { ...view, isSignedOut: true };
  act(() => { window.dispatchEvent(new CustomEvent(TAG_LINKS_EVENT, { detail: {} })); });
  expect(screen.getByRole('status')).toHaveTextContent('ctTagLinkSignedOut');
  screen.getAllByRole('switch').forEach(button => expect(button).toBeDisabled());
});

it('asks what to do when many people lost the label', async () => {
  view = { ...view, links: { t1: { on: true, removed: ['a', 'x@c.us'], untagged: ['b'], isRefused: false, newChats: 2 } } };
  const apply = vi.spyOn(tagLinks, 'apply').mockResolvedValue();
  const undo = vi.spyOn(tagLinks, 'undo').mockRejectedValueOnce(new TagLinkError('notSaved')).mockResolvedValue();
  await open();
  const [removed, untagged] = screen.getAllByRole('alert');
  expect(removed).toHaveTextContent('ctTagLostThere 2 ctTagMaybeMoved 2AnnarListSeparatorx');
  expect(untagged).toHaveTextContent('ctTagLostHere 1');
  fireEvent.click(screen.getByRole('button', { name: 'ctTagPutBack' }));
  await waitFor(() => expect(undo).toHaveBeenCalledWith('t1', 'removed'));
  await waitFor(() => expect(showAlert.mock.calls.at(-1)?.[0].message).toBe('ctTagNotSaved'));
  await waitFor(() => expect(screen.getByRole('button', { name: 'ctTagRemoveToo' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'ctTagRemoveToo' }));
  await waitFor(() => expect(apply).toHaveBeenCalledWith('t1', 'removed', ['a', 'x@c.us']));
  await waitFor(() => expect(screen.getByRole('button', { name: 'ctTagRemoveThere' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'ctTagRemoveThere' }));
  await waitFor(() => expect(apply).toHaveBeenCalledWith('t1', 'untagged', ['b']));
});

it('shows how many people are on each side before two tags are joined', async () => {
  view = { ...view, links: { t2: { on: false, removed: [], untagged: [], isRefused: false, twin: { here: 1, there: 3, both: 0, unknown: 2 } } } };
  const setLinked = vi.spyOn(tagLinks, 'setLinked').mockResolvedValue();
  await open();
  expect(within(row('Lead')).getByRole('alert')).toHaveTextContent('ctTagTwin 1,3,0,2');
  fireEvent.click(screen.getByRole('button', { name: 'ctTagTwinJoin' }));
  await waitFor(() => expect(setLinked).toHaveBeenCalledWith(tags[1], true, true));
  await waitFor(() => expect(screen.getByRole('button', { name: 'ctTagTwinApart' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'ctTagTwinApart' }));
  await waitFor(() => expect(setLinked).toHaveBeenLastCalledWith(tags[1], false, undefined));
});

it('cannot be switched before the first comparison', async () => {
  view = { isKnown: false, isEditable: false, links: {} };
  await open();
  screen.getAllByRole('switch').forEach(control => expect(control).toBeDisabled());
  expect(screen.getByRole('status')).toHaveTextContent('ctTagLinkWaiting');
});

it('adds a tag once', async () => {
  await open();
  const input = screen.getByRole('textbox', { name: 'enterNewTagName' });
  fireEvent.change(input, { target: { value: ' VIP ' } });
  fireEvent.submit(input);
  await waitFor(() => expect(input).toHaveValue(''));
  expect(screen.getAllByText('VIP')).toHaveLength(1);
  fireEvent.change(input, { target: { value: 'New' } });
  fireEvent.submit(input);
  expect(await screen.findByText('New')).toBeVisible();
});

it('is only for reading without the permission to edit contacts', async () => {
  await open({ canEdit: false });
  expect(screen.queryByRole('button')).toBeNull();
  screen.getAllByRole('switch').forEach(control => expect(control).toBeDisabled());
});

it('refreshes the lists when the tag manager opens', async () => {
  const refresh = vi.spyOn(tagLinks, 'refresh');
  await open();
  expect(refresh).toHaveBeenCalledOnce();
});

it('distinguishes an unconfirmed write from a refusal without promising a retry', async () => {
  view.links.t1.isPending = true;
  await open();
  expect(row('VIP')).toHaveTextContent('ctTagPending');
  expect(row('VIP')).not.toHaveTextContent('ctTagRefused');
  const { default: text } = await import('../../src/i18n/locales/en/contactsPage');
  expect(text.ctTagRefused).toBe('WhatsApp did not accept the last change.');
});

it('explains when a label creation can be retried', async () => {
  vi.spyOn(tagLinks, 'setLinked').mockRejectedValue(new TagLinkError('notReady', true));
  await open();
  fireEvent.click(within(row('Lead')).getByRole('switch'));
  await waitFor(() => expect(showAlert.mock.calls.at(-1)?.[0].message).toBe('ctTagCreationPending'));
});

it('warns while the disappearance of a deleted label is still being confirmed', async () => {
  vi.spyOn(tagLinks, 'remove').mockResolvedValue({ update: list => list, isLabelLeft: false, isDeletionPending: true });
  await open();
  await act(async () => { await filter.deleteTag(tags[0], true); });
  expect(showAlert).toHaveBeenCalledWith(expect.objectContaining({ message: 'ctLabelLeft', type: 'warning' }));
});

it('explains that a tag was renamed before deletion', async () => {
  vi.spyOn(tagLinks, 'remove').mockRejectedValue(new TagLinkError('renamed'));
  await open();
  await act(async () => { await filter.deleteTag(tags[0], true); });
  expect(showAlert).toHaveBeenCalledWith(expect.objectContaining({ message: 'ctTagRenamedBeforeDelete' }));
  expect(row('VIP')).toBeVisible();
});
