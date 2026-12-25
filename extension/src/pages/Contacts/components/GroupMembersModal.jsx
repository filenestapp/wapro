import React from 'react';
import { Users } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import { GetDisplayNameFromContact } from '../../../utils/functions';
import { memberName, memberPhone } from '../../../utils/groupMembers';
import { avatarTone, initialOf } from '../contactsModel';
import Modal from '../../../components/ui/Modal';

/**
 * GroupMembersModal Component
 * Modal for displaying group members list
 *
 * @param {boolean} isOpen - Whether modal is open
 * @param {Object} groupContact - Group contact object
 * @param {Array} members - Array of group member objects
 * @param {boolean} loading - Whether members are being loaded
 * @param {boolean} failed - Whether the members could not be read
 * @param {Function} onRetry - Handler for reading them again
 * @param {Function} onClose - Handler for closing modal
 */
const GroupMembersModal = ({
  isOpen,
  groupContact,
  members,
  loading,
  failed,
  onRetry,
  onClose
}) => {
  const { t } = useTranslation();

  if (!isOpen) {
    return null;
  }

  const groupName = groupContact ? GetDisplayNameFromContact(groupContact.contactInfo) : '';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={groupContact ? `${t('groupMembers')} - ${groupName}` : t('groupMembers')}
      size="lg"
    >
      <div className="space-y-4">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-8">
            <div className="animate-spin w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full mb-4"></div>
            <p className="text-gray-600 dark:text-gray-400">{t('loadingGroupMembers')}</p>
          </div>
        ) : failed ? (
          <div className="py-8 text-center" role="alert">
            <p className="text-gray-600 dark:text-gray-400">{t('ctMembersFailed')}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-4 rounded-full bg-[#5B3BEA] px-4 py-1.5 text-sm font-medium text-white hover:bg-[#4A2BC9]"
            >
              {t('ctMembersRetry')}
            </button>
          </div>
        ) : members.length > 0 ? (
          <>
            <div className="flex items-center justify-between mb-4">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {t('totalMembers', { count: members.length })}
              </p>
            </div>
            <div className="max-h-96 overflow-y-auto border border-gray-200 dark:border-gray-700 rounded-lg">
              <div className="divide-y divide-gray-200 dark:divide-gray-700">
                {members.map((member, index) => (
                  <div key={member.id || index} className="p-4 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
                    <div className="flex items-center space-x-3">
                      <span className={`flex h-10 w-10 flex-none items-center justify-center rounded-full text-sm font-semibold ${avatarTone(memberName(member) || member.id)}`} aria-hidden="true">
                        {initialOf(memberName(member))}
                      </span>

                      {/* Member Info */}
                      <div className="flex-1 min-w-0">
                        <h4 className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                          {memberName(member) || t('unknown')}
                        </h4>
                        <p className="text-sm text-gray-500 dark:text-gray-400 truncate">
                          {memberPhone(member) || t('ctNumberHidden')}
                        </p>

                        {/* Member Badges */}
                        <div className="flex items-center space-x-2 mt-1">
                          {member.isMyContact && (
                            <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200">
                              {t('myContact')}
                            </span>
                          )}
                          {member.isSuperAdmin && (
                            <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200">
                              {t('superAdmin') || 'Super Admin'}
                            </span>
                          )}
                          {member.isAdmin && !member.isSuperAdmin && (
                            <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200">
                              {t('admin')}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : (
          <div className="text-center py-8">
            <Users size={48} className="mx-auto text-gray-400 mb-4" />
            <p className="text-gray-600 dark:text-gray-400">
              {t('noGroupMembersFound')}
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default GroupMembersModal;
