import { useCallback, useRef, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { sortMembers } from '../../../utils/groupMembers';

/** Loads and shows the members of a group. `groupMembersFailed`: they could not be read, which is not an empty group. */
export const useGroupMembers = (whatsappService) => {
  const [showGroupMembersModal, setShowGroupMembersModal] = useState(false);
  const [selectedGroupContact, setSelectedGroupContact] = useState(null);
  const [groupMembers, setGroupMembers] = useState([]);
  const [loadingGroupMembers, setLoadingGroupMembers] = useState(false);
  const [groupMembersFailed, setGroupMembersFailed] = useState(false);
  // An answer for a group that is not shown any more is ignored.
  const latest = useRef(0);

  const handleViewGroupMembers = useCallback(async (contact) => {
    if (!contact?.contactInfo?.isGroup) return;
    const request = ++latest.current;

    setSelectedGroupContact(contact);
    setGroupMembers([]);
    setGroupMembersFailed(false);
    setLoadingGroupMembers(true);
    setShowGroupMembersModal(true);

    try {
      const members = await whatsappService.request('GET_GROUP_PARTICIPANTS', { groupId: contact.id });
      if (request === latest.current) setGroupMembers(sortMembers(members));
    } catch (error) {
      debugLogger.error('Failed to get group members:', error);
      if (request === latest.current) setGroupMembersFailed(true);
    } finally {
      if (request === latest.current) setLoadingGroupMembers(false);
    }
  }, [whatsappService]);

  const closeGroupMembersModal = useCallback(() => {
    latest.current += 1;
    setShowGroupMembersModal(false);
    setSelectedGroupContact(null);
    setGroupMembers([]);
    setGroupMembersFailed(false);
    setLoadingGroupMembers(false);
  }, []);

  return {
    showGroupMembersModal,
    selectedGroupContact,
    groupMembers,
    loadingGroupMembers,
    groupMembersFailed,
    handleViewGroupMembers,
    closeGroupMembersModal,
  };
};
