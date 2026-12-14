import { useState, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';

/**
 * Custom hook for managing group members
 * Handles fetching and displaying group members
 */
export const useGroupMembers = (whatsappService, showAlert, t) => {
  const [showGroupMembersModal, setShowGroupMembersModal] = useState(false);
  const [selectedGroupContact, setSelectedGroupContact] = useState(null);
  const [groupMembers, setGroupMembers] = useState([]);
  const [loadingGroupMembers, setLoadingGroupMembers] = useState(false);

  const handleViewGroupMembers = useCallback(async (contact) => {
    if (!contact.contactInfo.isGroup) return;

    setSelectedGroupContact(contact);
    setLoadingGroupMembers(true);
    setShowGroupMembersModal(true);

    try {
      // Call WhatsApp service to get group participants
      const members = await whatsappService.request('GET_GROUP_PARTICIPANTS', {
        groupId: contact.id
      });

      // Sort group members by hierarchy: superadmin > admin > normal
      const sortedMembers = (members || []).sort((a, b) => {
        // Define priority values
        const getPriority = (member) => {
          if (member.isSuperAdmin) return 3; // Highest priority
          if (member.isAdmin) return 2;      // Medium priority
          return 1;                          // Normal member - lowest priority
        };

        const priorityA = getPriority(a);
        const priorityB = getPriority(b);

        // Sort by priority (descending)
        if (priorityA !== priorityB) {
          return priorityB - priorityA;
        }

        // If same priority, sort by name alphabetically
        const nameA = (a.name || a.pushname || '').toLowerCase();
        const nameB = (b.name || b.pushname || '').toLowerCase();
        return nameA.localeCompare(nameB);
      });

      setGroupMembers(sortedMembers);
    } catch (error) {
      debugLogger.error('Failed to get group members:', error);
      showAlert({
        title: t('error'),
        message: t('failedToGetGroupMembers'),
        type: 'error'
      });
      setGroupMembers([]);
    } finally {
      setLoadingGroupMembers(false);
    }
  }, [whatsappService, showAlert, t]);

  const closeGroupMembersModal = useCallback(() => {
    setShowGroupMembersModal(false);
    setSelectedGroupContact(null);
    setGroupMembers([]);
  }, []);

  return {
    showGroupMembersModal,
    selectedGroupContact,
    groupMembers,
    loadingGroupMembers,
    handleViewGroupMembers,
    closeGroupMembersModal,
  };
};
