import React, { useEffect } from 'react';
import { MessageCircle, Send, X } from 'lucide-react';
import Switch from '../../../components/ui/Switch';
import { avatarTone, initialOf } from '../../Contacts/contactsModel';
import TagChip from '../../Contacts/components/TagChip';
import { groupMeta } from './groupMeta';
import MemberList from './MemberList';

const outline = 'inline-flex items-center gap-1.5 rounded-full border border-gray-300 px-3.5 py-1.5 text-sm font-medium text-[#4A2BC9] hover:border-[#5B3BEA] hover:bg-[#F3F0FF] dark:border-gray-600 dark:text-[#B9A8FF] dark:hover:bg-[#7C63F7]/20';

/** The right-hand side of the Groups page: what one group is, whether its chat goes to the cloud, and who is in it. */
const GroupDetail = ({
  group, tagColors, members, membersFailed, cloudSyncOn, canSync, canUpdate, closeOnEscape,
  onClose, onOpenChat, onAddToBulk, onEditTags, onToggleSync, onOpenSettings, onRetryMembers, onExport, t,
}) => {
  useEffect(() => {
    if (!closeOnEscape) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [closeOnEscape, onClose]);

  const { name, tags, isMember, canSend, isSynced, wasSynced } = group;
  const hasLeft = isMember === false;

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto p-5">
      <div className="flex items-start gap-3.5">
        <span className={`flex h-12 w-12 flex-none items-center justify-center rounded-full text-lg font-semibold ${avatarTone(name)}`} aria-hidden="true">
          {initialOf(name)}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-base font-semibold text-[#16132B] dark:text-gray-50">{name}</h2>
          <p className="mt-1 text-xs leading-relaxed text-gray-600 dark:text-gray-300">{groupMeta(group, t)}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={t('close')} className="rounded-full p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {hasLeft && <p className="text-sm leading-relaxed text-gray-600 dark:text-gray-300">{t('gpLeftHint')}</p>}
      <div className="flex flex-wrap gap-2">
        {hasLeft ? (
          <button type="button" onClick={onOpenChat} className={outline}>{t('gpViewChat')}</button>
        ) : (
          <button type="button" onClick={onOpenChat} className="inline-flex items-center gap-1.5 rounded-full bg-[#5B3BEA] px-3.5 py-1.5 text-sm font-medium text-white hover:bg-[#4A2BC9]">
            <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
            {t('ctOpenChat')}
          </button>
        )}
        {canSend === true && (
          <button type="button" onClick={onAddToBulk} className={outline}>
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            {t('ctAddToBulk')}
          </button>
        )}
      </div>
      {!hasLeft && canSend === false && (
        <p className="rounded-lg bg-[#FFF7E6] px-3 py-2.5 text-xs leading-relaxed text-[#7A4A00] dark:bg-amber-900/30 dark:text-amber-200">{t('gpNoBulk')}</p>
      )}

      {(tags.length > 0 || canUpdate) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {tags.map((tag) => <TagChip key={tag} tag={tag} color={tagColors[tag]} />)}
          {canUpdate && (
            <button type="button" onClick={onEditTags} className="rounded-full border border-dashed border-gray-400 px-2.5 text-xs leading-5 text-gray-600 hover:border-[#5B3BEA] hover:text-[#4A2BC9] dark:border-gray-500 dark:text-gray-300">
              {t(tags.length ? 'ctEditTags' : 'ctAddTag')}
            </button>
          )}
        </div>
      )}

      {/* What is switched on can always be switched off again. */}
      {(isSynced || (canSync && !hasLeft)) && (
        <div className="flex items-center gap-3.5 rounded-xl border border-gray-200 p-3.5 dark:border-gray-700">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-[#16132B] dark:text-gray-100">{t('gpSyncTitle')}</p>
            <p className="mt-1 text-xs leading-relaxed text-gray-600 dark:text-gray-300">
              {t(!cloudSyncOn ? 'gpCloudOff' : isSynced ? 'gpSyncOn' : wasSynced ? 'gpSyncStopped' : 'gpSyncOff')}
            </p>
            {!cloudSyncOn && <button type="button" onClick={onOpenSettings} className={`${outline} mt-2.5`}>{t('gpToSettings')}</button>}
          </div>
          {(cloudSyncOn || isSynced) && <Switch checked={isSynced} onChange={onToggleSync} ariaLabel={t('gpSyncSwitch')} />}
        </div>
      )}

      {!hasLeft && <MemberList key={group.id} members={members} failed={membersFailed} onRetry={onRetryMembers} onExport={onExport} t={t} />}
    </div>
  );
};

export default GroupDetail;
