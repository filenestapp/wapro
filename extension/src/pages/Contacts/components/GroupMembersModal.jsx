import React from 'react';
import { Users } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import { GetDisplayNameFromContact } from '../../../utils/functions';
import Modal from '../../../components/ui/Modal';

/**
 * GroupMembersModal Component
 * Modal for displaying group members list
 *
 * @param {boolean} isOpen - Whether modal is open
 * @param {Object} groupContact - Group contact object
 * @param {Array} members - Array of group member objects
 * @param {boolean} loading - Whether members are being loaded
 * @param {Function} onClose - Handler for closing modal
 */
const GroupMembersModal = ({
  isOpen,
  groupContact,
  members,
  loading,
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
                  <div key={index} className="p-4 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
                    <div className="flex items-center space-x-3">
                      {/* Avatar */}
                      <div className="flex-shrink-0">
                        {member.customData?.profilePicThumb || member.contactInfo?.profilePicThumb ? (
                          <img
                            src={member.customData?.profilePicThumb || member.contactInfo?.profilePicThumb}
                            alt={member.name || member.pushname}
                            className="w-10 h-10 rounded-full object-cover border-2 border-gray-200 dark:border-gray-600"
                            onError={(e) => {
                              e.target.style.display = 'none';
                              e.target.nextElementSibling.style.display = 'flex';
                            }}
                          />
                        ) : null}
                        <div className={`w-10 h-10 rounded-full bg-gradient-to-br from-blue-500 to-purple-600 ${member.customData?.profilePicThumb || member.contactInfo?.profilePicThumb ? 'hidden' : 'flex'} items-center justify-center text-white font-semibold text-sm`}>
                          {(member.name || member.pushname || member.id || '').charAt(0).toUpperCase()}
                        </div>
                      </div>

                      {/* Member Info */}
                      <div className="flex-1 min-w-0">
                        <h4 className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                          {member.name || member.pushname || member.id || t('unknown')}
                        </h4>
                        <p className="text-sm text-gray-500 dark:text-gray-400 truncate">
                          {member.phone || member.number || member.id || ''}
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
