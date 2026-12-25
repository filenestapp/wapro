import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import GroupMembersModal from '../../src/pages/Contacts/components/GroupMembersModal';
import { useGroupMembers } from '../../src/pages/Contacts/hooks/useGroupMembers';
import ForwardRuleEditor from '../../src/pages/MessageForwarding/components/ForwardRuleEditor';
import { emptyMatcher } from '../../src/pages/MessageForwarding/utils/forwardRules';
import { memberPhone } from '../../src/utils/groupMembers';

vi.mock('../../src/hooks/useTranslation', () => ({ useTranslation: () => ({ t: key => key }) }));

const group = id => ({ id, contactInfo: { isGroup: true, name: id } });
const whatsapp = { request: vi.fn() };

const Page = () => {
  const members = useGroupMembers(whatsapp);
  return (
    <>
      {['1@g.us', '2@g.us'].map(id => <button key={id} onClick={() => members.handleViewGroupMembers(group(id))}>{`open ${id}`}</button>)}
      <GroupMembersModal
        isOpen={members.showGroupMembersModal}
        groupContact={members.selectedGroupContact}
        members={members.groupMembers}
        loading={members.loadingGroupMembers}
        failed={members.groupMembersFailed}
        onRetry={() => members.handleViewGroupMembers(members.selectedGroupContact)}
        onClose={members.closeGroupMembersModal}
      />
    </>
  );
};
const click = name => act(async () => { fireEvent.click(screen.getByText(name)); });

beforeEach(() => { whatsapp.request.mockReset(); });

it('says that the members could not be read, and reads them again', async () => {
  whatsapp.request.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce([
    { id: '5@lid', phone: '5', pushname: 'Zoe' }, { id: '6@c.us', phone: '6', name: 'Bob', isAdmin: true },
  ]);
  render(<Page />);
  await click('open 1@g.us');
  expect(screen.getByText('ctMembersFailed')).toBeTruthy();
  expect(screen.queryByText('noGroupMembersFound')).toBeNull();
  await click('ctMembersRetry');
  expect(screen.getAllByRole('heading', { level: 4 }).map(item => item.textContent)).toEqual(['Bob', 'Zoe']);
  expect(screen.getByText('ctNumberHidden')).toBeTruthy();
});

it('shows only the members of the group that was opened last', async () => {
  let answerFirst;
  whatsapp.request.mockImplementation((_type, { groupId }) => (groupId === '1@g.us'
    ? new Promise(resolve => { answerFirst = resolve; }) : Promise.resolve([{ id: '6@c.us', name: 'Bob' }])));
  render(<Page />);
  await click('open 1@g.us');
  await click('open 2@g.us');
  await act(async () => answerFirst([{ id: '7@c.us', name: 'Old' }]));
  expect(screen.getByText('Bob')).toBeTruthy();
  expect(screen.queryByText('Old')).toBeNull();
});

it('never shows the digits of a hidden ID as a phone number', () => {
  expect(memberPhone({ id: '123456@lid', phone: '123456', formattedPhone: '+12 3456' })).toBe('');
  expect(memberPhone({ id: '123456@lid', phone: '123456', formattedPhone: 'Unknown user' })).toBe('');
  expect(memberPhone({ id: '123456@lid', phone: '123456', formattedPhone: '+65∙∙∙∙∙∙12' })).toBe('+65∙∙∙∙∙∙12');
  expect(memberPhone({ id: '123456@lid', phone: '6580001111' })).toBe('6580001111');
  expect(memberPhone({ id: '6580001111@c.us', phone: '6580001111', formattedPhone: '+65 8000 1111' })).toBe('+65 8000 1111');
});

it('the rule editor offers a member without a name as hidden, and reads the members again', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const onNeedMembers = vi.fn();
  const rule = { id: 'r', name: 'R', enabled: true, sourceChatId: '1@g.us', targetChatId: '', matchers: [{ ...emptyMatcher(), senderId: 'x' }] };
  const editor = state => (
    <ForwardRuleEditor mode="edit" rule={rule} contacts={[]} groupMembers={() => state} onNeedMembers={onNeedMembers} canUpdate t={key => key} onClose={() => {}} />
  );
  const { container, rerender } = render(editor({ list: [], error: 'timeout' }));
  onNeedMembers.mockClear();
  fireEvent.click(screen.getByText('ctMembersRetry'));
  expect(onNeedMembers).toHaveBeenCalledExactlyOnceWith('1@g.us');
  rerender(editor({ list: [{ id: '123@lid', phone: '123' }, { id: '6@c.us', phone: '6', name: 'Bob' }], error: null }));
  expect(screen.queryByText('ctMembersRetry')).toBeNull();
  expect([...container.querySelectorAll('datalist option')].map(option => option.getAttribute('label'))).toEqual(['ctNumberHidden', 'Bob · 6']);
  vi.unstubAllGlobals();
});
