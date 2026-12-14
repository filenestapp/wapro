import React, { useState, useRef, useEffect } from 'react';
import {
  Check, Cake, MessageCircle, Smartphone, Building2, CheckCircle, UserX,
  User, Phone, Mail, Tag, Globe, Settings, Edit, Users, Trash2,
  Podcast,
  Pencil, Pin, PinOff, AlertTriangle, Shield,
  Ban,
  AlertTriangleIcon,
  BanIcon,
  Download, RefreshCw, X, ChevronDown, Cloud,
} from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import { GetDisplayNameFromContact, isBirthdayToday, isBirthdayThisWeek, getDaysUntilBirthday } from '../../../utils/functions';
import { getLanguageName } from '../../../config/languageConfig';
import ActionsConfig from '../../../config/actionsConfig';

/**
 * ContactCard Component
 * Displays individual contact information with status indicators and action buttons
 *
 * @param {Object} contact - Contact object
 * @param {boolean} isSelected - Whether contact is selected
 * @param {Object} tagColors - Map of tag names to colors
 * @param {Function} onSelect - Handler for contact selection
 * @param {Function} onEdit - Handler for edit action
 * @param {Function} onSendMessage - Handler for send message action
 * @param {Function} onViewGroupMembers - Handler for viewing group members
 */
const ContactCard = ({
  contact,
  isSelected,
  tagColors,
  onSelect,
  onEdit,
  onSendMessage,
  onViewGroupMembers,
  onDelete,
  onTogglePin,
  syncState,
  onSyncMessages,
  onCancelSync,
  canUpdate = true,
  canDelete = true,
  canSyncMessages = true,
}) => {
  const { t } = useTranslation();
  const [showSyncMenu, setShowSyncMenu] = useState(false);
  const syncMenuRef = useRef(null);

  // Close sync menu on outside click
  useEffect(() => {
    if (!showSyncMenu) return;
    const handleClickOutside = (e) => {
      if (syncMenuRef.current && !syncMenuRef.current.contains(e.target)) {
        setShowSyncMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showSyncMenu]);

  const hasChat = contact.contactInfo?.hasChat === true;
  const isSyncing = syncState?.syncing === true;
  const hasSyncedBefore = !!contact.customData?.lastSyncedMessageTimestamp;

  const handleSyncOption = (mode, background = false) => {
    setShowSyncMenu(false);
    onSyncMessages?.(contact, mode, background);
  };

  const displayName = GetDisplayNameFromContact(contact.contactInfo);
  const displayPhone = contact.contactInfo?.formattedPhone || contact.contactInfo?.phone || '';
  const isMyContact = contact.contactInfo?.isMyContact;
  const isWAContact = contact.contactInfo?.isWaContact;
  const isBusiness = contact.contactInfo?.isBusiness;
  const isEnterprise = contact.contactInfo?.isEnterprise;
  const isVerified = contact.contactInfo?.verifiedLevel > 0;
  const isContactBlocked = contact.contactInfo?.isContactBlocked;
  const isMe = contact.contactInfo?.isMe;
  const isWhatsAppContact = true;
  const isManual = contact.contactInfo?.isManual;
  const isPinned = contact.contactInfo?.pin;
  const isSpam = contact.contactInfo?.spam;

  // Birthday checks
  const birthday = contact.customData?.birthday;
  const hasBirthdayToday = isBirthdayToday(birthday);
  const hasBirthdayThisWeek = isBirthdayThisWeek(birthday);

  // Handle card click for selection
  const handleCardClick = (e) => {
    if (e.target.closest('button')) {
      return;
    }
    onSelect?.(isManual, contact.id);
  };

  // Handle pin toggle
  const handlePinToggle = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onTogglePin?.(contact.id, !isPinned);
  };

  return (
    <div
      className={`card hover:shadow-md transition-all duration-200 cursor-pointer relative ${
        isSpam
          ? 'bg-red-50 dark:bg-red-900/10 border-red-200 dark:border-red-700 hover:bg-red-100 dark:hover:bg-red-900/20'
          : hasBirthdayToday
            ? 'bg-pink-50 dark:bg-pink-900/10 border-pink-200 dark:border-pink-700 hover:bg-pink-100 dark:hover:bg-pink-900/20'
            : isSelected
              ? 'bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-700 shadow-md'
              : hasBirthdayThisWeek
                ? 'bg-yellow-50 dark:bg-yellow-900/10 border-yellow-200 dark:border-yellow-700 hover:bg-yellow-100 dark:hover:bg-yellow-900/20'
                : 'hover:bg-gray-50 dark:hover:bg-gray-700'
      }`}
      onClick={handleCardClick}
    >
      {/* Selected indicator */}
      {isSelected && (
        <div className="absolute top-3 left-3 z-10">
          <div className="bg-blue-500 text-white rounded-full p-1">
            <Check size={14} />
          </div>
        </div>
      )}

      <div className="flex items-center justify-between w-full">
        <div className="flex items-center space-x-3 flex-1">
          {/* Avatar */}
          <div className="flex-shrink-0">
            {contact.customData?.profilePicThumb ? (
              <img
                src={contact.customData.profilePicThumb}
                alt={displayName}
                className="w-12 h-12 rounded-full object-cover border-2 border-gray-200 dark:border-gray-600"
                onError={(e) => {
                  e.target.style.display = 'none';
                  e.target.nextElementSibling.style.display = 'flex';
                }}
              />
            ) : null}
            <div className={`w-12 h-12 rounded-full bg-gradient-to-br from-blue-500 to-purple-600 ${contact.customData?.profilePicThumb ? 'hidden' : 'flex'} items-center justify-center text-white font-semibold text-lg`}>
              {displayName.charAt(0).toUpperCase()}
            </div>
          </div>

          <div className="flex-1">
            <div className="flex items-center space-x-2 mb-1">
              <h3 className="font-medium text-gray-900 dark:text-gray-100">
                {displayName}
                {isMe && (
                <span className="ml-1 inline-flex items-center text-blue-600 dark:text-blue-400">
                  ({t('me')})
                </span>
              )}
              </h3>

              {/* Spam Status Indicator */}
              {isSpam && (
                <span className="inline-flex items-center  text-red-800 dark:text-red-200">
                  <AlertTriangle size={12} className="mr-1">
                    <title>{t('spamContact')}</title>
                  </AlertTriangle>
                </span>
              )}

              {/* Pin Status Indicator */}
              {isPinned && (
                <span className="inline-flex items-center text-red-600 dark:text-red-400">
                  <Pin size={12} className="mr-1">
                    <title>{t('pinnedContact')}</title>
                  </Pin>
                </span>
              )}

              {/* Status Indicators */}
              {hasBirthdayToday && (
                <span className="inline-flex items-center bg-gradient-to-r from-pink-500 to-purple-500 text-white shadow-md px-2 py-1 rounded-full text-sm font-medium">
                  <Cake size={14} className="mr-1" />
                  {t('birthdayToday') || 'Today!'}
                </span>
              )}
              {!hasBirthdayToday && hasBirthdayThisWeek && (
                <span className="inline-flex items-center text-yellow-800 dark:text-yellow-200">
                  <Cake size={12} className="mr-1" />
                  {t('birthdayThisWeek') || 'Soon'}
                </span>
              )}
              {isWAContact && (
                <span className="inline-flex items-center text-green-800 dark:text-green-200">
                  <MessageCircle size={12} className="mr-1">
                    <title>{t('whatsappContact')}</title>
                  </MessageCircle>
                </span>
              )}
              {isMyContact && (
                <span className="inline-flex items-center text-yellow-800 dark:text-yellow-200">
                  <Smartphone size={12}>
                    <title>{t('myPhoneContact')}</title>
                  </Smartphone>
                </span>
              )}
              {isBusiness && (
                <span className="inline-flex items-center text-blue-800 dark:text-blue-200">
                  <Building2 size={12} className="mr-1">
                    <title>{t('businessAccount')}</title>
                  </Building2>
                </span>
              )}
              {isEnterprise && (
                <span className="inline-flex items-center text-purple-800 dark:text-purple-200">
                  <Building2 size={12} className="mr-1">
                    <title>{t('enterpriseAccount')}</title>
                  </Building2>
                </span>
              )}
              {isVerified && (
                <span className="inline-flex items-center text-green-600 dark:text-green-400">
                  <CheckCircle size={12}>
                    <title>{t('verifiedAccount')}</title>
                  </CheckCircle>
                </span>
              )}
              {isContactBlocked && (
                <span className="inline-flex items-center text-red-600 dark:text-red-400">
                  <Ban size={12}>
                    <title>{t('blockedAccount')}</title>
                  </Ban>
                </span>
              )}
            </div>

            {/* Contact Details */}
            <div className="text-sm text-gray-600 dark:text-gray-400 space-y-1">
              {displayPhone && (
                <div className="flex items-center">
                  <Phone size={12} className="mr-2">
                    <title>{t('phone')}</title>
                  </Phone>
                  {displayPhone}
                </div>
              )}
              {contact.customData?.email && (
                <div className="flex items-center">
                  <Mail size={12} className="mr-2">
                    <title>{t('email')}</title>
                  </Mail>
                  {contact.customData.email}
                </div>
              )}
              {contact.customData?.customTags && contact.customData.customTags.length > 0 && (
                <div className="flex items-center">
                  <Tag size={12} className="mr-2">
                    <title>{t('customTags')}</title>
                  </Tag>
                  <div className="flex flex-wrap gap-1">
                    {contact.customData.customTags.map((tag, index) => {
                      const tagColor = tagColors[tag];
                      return (
                        <span
                          key={index}
                          className="px-1.5 py-0.5 rounded text-xs font-medium"
                          style={{
                            backgroundColor: tagColor || '#f3f4f6',
                            color: tagColor ? 'white' : '#6b7280',
                          }}
                        >
                          {tag}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex items-center">
                <Cake size={12} className="mr-2">
                  <title>{t('birthday')}</title>
                </Cake>
                {contact.customData?.birthday ? (
                  <span className={`text-xs px-2 py-1 rounded-full ${
                    hasBirthdayToday
                      ? 'bg-gradient-to-r from-pink-500 to-purple-500 text-white font-semibold'
                      : hasBirthdayThisWeek
                        ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200 font-medium'
                        : 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200'
                  }`}>
                    {new Date(contact.customData.birthday).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric'
                    })}
                    {hasBirthdayToday && ' 🎉'}
                    {!hasBirthdayToday && hasBirthdayThisWeek && ` (${getDaysUntilBirthday(contact.customData.birthday)} days)`}
                  </span>
                ) : (
                  <button
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onEdit?.(contact);
                    }}
                    className="text-xs px-2 py-1 rounded-full bg-gray-100 text-gray-500 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-400 dark:hover:bg-gray-600 transition-colors cursor-pointer"
                    title={t('clickToSetBirthday')}
                  >
                    {t('notSet') || 'Not Set'}
                  </button>
                )}
              </div>
              <div className="flex items-center">
                <Globe size={12} className="mr-2">
                  <title>{t('language')}</title>
                </Globe>
                <span className="text-xs px-2 py-1 bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200 rounded-full">
                  {contact.customData?.language
                    ? (getLanguageName(contact.customData.language) || contact.customData.language.toUpperCase())
                    : 'English'}
                </span>
              </div>
              {contact.customData?.functions && contact.customData.functions.length > 0 && (
                <div className="flex items-center">
                  <Settings size={12} className="mr-2">
                    <title>{t('functions')}</title>
                  </Settings>
                  <div className="flex flex-wrap gap-1">
                    {contact.customData.functions.map((func, index) => {
                      const functionName = typeof func === 'string' ? func : func.name;
                      const IconComponent = ActionsConfig.getIconNameByName(functionName, func?.icon||'');
                      return (
                        <span
                          key={index}
                          className="rounded text-sm font-medium bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200 px-1.5 py-0.5"
                        >
                          <IconComponent size={12}>
                            <title>{functionName}</title>
                          </IconComponent>
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}
              {contact.contactInfo?.status && (
                <div className="flex items-center">
                  <Podcast size={12} className="mr-2">
                    <title>{t('status')}</title>
                  </Podcast>
                  {contact.contactInfo.status}
                </div>
              )}
              {contact.customData?.notes && (
                <div className="flex items-center">
                  <Pencil size={12} className="mr-2">
                    <title>{t('notes')}</title>
                  </Pencil>
                  {contact.customData.notes}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col items-center space-y-2">
          {/* Pin Toggle Button */}
          <button
            onClick={handlePinToggle}
            className={`p-2 rounded-lg transition-colors duration-150 ${
              isPinned
                ? 'text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20'
                : 'text-gray-400 hover:text-red-600 hover:bg-gray-50 dark:hover:bg-gray-800 dark:hover:text-red-400'
            }`}
            title={isPinned ? t('unpinContact') : t('pinContact')}
          >
            {isPinned ? (
              <PinOff size={16} title={t('unpinContact')} />
            ) : (
              <Pin size={16} title={t('pinContact')} />
            )}
          </button>

          <button
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSendMessage?.(contact);
            }}
            className="p-2 text-green-600 hover:text-green-700 hover:bg-green-50 dark:hover:bg-green-900/20 rounded-lg transition-colors duration-150"
            title={t('sendMessage')}
          >
            <MessageCircle size={16} title={t('sendMessage')} />
          </button>

          {contact.contactInfo.isGroup && (
            <button
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onViewGroupMembers?.(contact);
              }}
              className="p-2 text-blue-600 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-lg transition-colors duration-150"
              title={t('viewGroupMembers')}
            >
              <Users size={16} title={t('viewGroupMembers')} />
            </button>
          )}

          {/* Message Sync Button - only for contacts with chat history */}
          {hasChat && !isSyncing && canSyncMessages && (
            <div className="relative" ref={syncMenuRef}>
              <button
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowSyncMenu(!showSyncMenu);
                }}
                className="p-2 text-purple-600 hover:text-purple-700 hover:bg-purple-50 dark:hover:bg-purple-900/20 rounded-lg transition-colors duration-150 group"
                title={t('syncMessages')}
              >
                <Download size={16} className="group-hover:hidden" />
                <RefreshCw size={16} className="hidden group-hover:block" />
              </button>
              {showSyncMenu && (
                <div className="absolute right-full mr-1 top-0 w-48 bg-white dark:bg-gray-800 rounded-lg shadow-lg border border-gray-200 dark:border-gray-600 z-50 py-1">
                  <button
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleSyncOption('full'); }}
                    className="w-full text-left px-3 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-2"
                  >
                    <Download size={14} />
                    <span>{t('fullSync')}</span>
                  </button>
                  <button
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleSyncOption('incremental'); }}
                    disabled={!hasSyncedBefore}
                    className={`w-full text-left px-3 py-2 text-sm flex items-center gap-2 ${
                      hasSyncedBefore
                        ? 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'
                        : 'text-gray-400 dark:text-gray-500 cursor-not-allowed'
                    }`}
                    title={!hasSyncedBefore ? t('noPreviousSync') : ''}
                  >
                    <RefreshCw size={14} />
                    <span>{t('incrementalSync')}</span>
                  </button>
                  <div className="border-t border-gray-200 dark:border-gray-600 my-1" />
                  <button
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleSyncOption('full', true); }}
                    className="w-full text-left px-3 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center gap-2"
                  >
                    <Cloud size={14} />
                    <span>{t('backgroundSync')}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Sync Progress - spinning icon + progress tooltip on hover */}
          {hasChat && isSyncing && (
            <div className="relative group/sync p-2">
              <RefreshCw size={16} className="animate-spin text-purple-600 dark:text-purple-400 cursor-wait" />
              {/* Hover tooltip showing sync progress */}
              <div className="absolute right-full mr-2 top-1/2 -translate-y-1/2 hidden group-hover/sync:flex items-center bg-gray-900 dark:bg-gray-700 text-white text-xs rounded-lg px-3 py-2 whitespace-nowrap z-50 shadow-lg">
                <RefreshCw size={10} className="animate-spin mr-1.5 flex-shrink-0" />
                <span>
                  {syncState?.phase === 'fetching'
                    ? t('fetchingMessages')
                    : syncState?.phase === 'syncing'
                      ? `${syncState.syncedMessages || 0} ${t('messagesSynced')}`
                      : syncState?.phase === 'completed'
                        ? t('syncComplete')
                        : t('syncing')}
                </span>
                <button
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onCancelSync?.(contact.id);
                  }}
                  className="ml-2 text-gray-400 hover:text-red-400 transition-colors flex-shrink-0"
                  title={t('cancel') || 'Cancel'}
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

          {canUpdate && (
            <button
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onEdit?.(contact);
              }}
              className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-50 dark:hover:bg-gray-800 dark:hover:text-gray-300 rounded-lg transition-colors duration-150"
              title={isWhatsAppContact ? t('editCustomData') : t('editContact')}
            >
              <Edit size={16} title={t('editContact')} />
            </button>
          )}

          {/* Delete button - only show for manual contacts (isManual=true) */}
          {isManual && canDelete && (
            <button
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onDelete?.(contact);
              }}
              className="p-2 text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors duration-150"
              title={t('deleteContactTitle')}
            >
              <Trash2 size={16} title={t('deleteContactTitle')} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

// PERFORMANCE: Wrap with React.memo to prevent unnecessary re-renders
// Only re-render when contact data, selection state, or tag colors change
const MemoizedContactCard = React.memo(ContactCard, (prevProps, nextProps) => {
  return (
    prevProps.contact === nextProps.contact &&
    prevProps.isSelected === nextProps.isSelected &&
    prevProps.tagColors === nextProps.tagColors
  );
});

MemoizedContactCard.displayName = 'ContactCard';

export default MemoizedContactCard;
