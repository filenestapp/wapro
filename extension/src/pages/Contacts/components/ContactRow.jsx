import React from 'react';
import { Edit, MessageCircle, Phone, Pin, Trash2 } from 'lucide-react';
import { GetDisplayNameFromContact } from '../../../utils/functions';
import { avatarTone, contactLabels, initialOf } from '../contactsModel';
import TagChip from './TagChip';

const MAX_CHIPS = 3;

const QuickAction = ({ icon: Icon, label, onClick, danger }) => (
  <button
    type="button"
    onClick={(e) => {
      e.stopPropagation();
      onClick();
    }}
    onKeyDown={(e) => e.stopPropagation()}
    aria-label={label}
    title={label}
    className={`inline-flex h-7 w-7 items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] ${
      danger
        ? 'text-[#B42318] hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-900/30'
        : 'text-gray-500 hover:bg-[#F3F0FF] hover:text-[#4A2BC9] dark:text-gray-300 dark:hover:bg-[#7C63F7]/20 dark:hover:text-[#B9A8FF]'
    }`}
  >
    <Icon className="h-4 w-4" aria-hidden="true" />
  </button>
);

/** A WhatsApp label: a dot in the label's colour followed by its name. */
const LabelChip = ({ label }) => (
  <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-gray-200 px-2 text-xs leading-5 text-gray-700 dark:border-gray-600 dark:text-gray-200">
    <span
      className="h-2 w-2 flex-none rounded-full bg-gray-400"
      style={label.colorHex ? { backgroundColor: label.colorHex } : undefined}
      aria-hidden="true"
    />
    <span className="truncate">{label.name}</span>
  </span>
);

/**
 * One contact card in the grid: checkbox, avatar, name, phone, custom tags and
 * WhatsApp labels. Clicking the card opens its details; hover shows quick actions.
 */
const ContactRow = ({
  contact,
  active,
  selected,
  tagColors,
  labelsById,
  onOpen,
  onToggleSelect,
  onOpenChat,
  onViewCalls,
  onEdit,
  onDelete,
  t,
}) => {
  const name = GetDisplayNameFromContact(contact.contactInfo, contact.id?.split('@')[0]);
  const phone = contact.contactInfo?.formattedPhone || contact.contactInfo?.phone || '';
  const tags = contact.customData?.customTags || [];
  const labels = contactLabels(contact, labelsById);
  const picture = contact.customData?.profilePicThumb;
  const hasActions = onOpenChat || onViewCalls || onEdit || onDelete;

  return (
    <li className="min-w-0">
      <div
        role="button"
        tabIndex={0}
        aria-current={active ? 'true' : undefined}
        onClick={() => onOpen(contact)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpen(contact);
          }
        }}
        className={`group relative flex h-full cursor-pointer flex-col gap-2 rounded-xl border p-3 outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] ${
          active
            ? 'border-[#5B3BEA] bg-[#F3F0FF] dark:border-[#7C63F7] dark:bg-[#7C63F7]/20'
            : selected
              ? 'border-[#5B3BEA]/40 bg-white dark:border-[#7C63F7]/50 dark:bg-gray-800'
              : 'border-gray-200 bg-white hover:border-[#5B3BEA]/40 hover:shadow-sm dark:border-gray-700 dark:bg-gray-800 dark:hover:border-[#7C63F7]/50'
        }`}
      >
        <div className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={selected}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={() => onToggleSelect(contact)}
            aria-label={t('ctSelectContact', { name })}
            className="h-4 w-4 flex-none rounded border-gray-300 accent-[#5B3BEA]"
          />
          {picture ? (
            <img src={picture} alt="" className="h-9 w-9 flex-none rounded-full object-cover" />
          ) : (
            <span className={`flex h-9 w-9 flex-none items-center justify-center rounded-full text-sm font-semibold ${avatarTone(name)}`} aria-hidden="true">
              {initialOf(name)}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1">
              <span className="truncate text-sm font-medium text-[#16132B] dark:text-gray-100">{name}</span>
              {contact.contactInfo?.pin && (
                <Pin className="h-3 w-3 flex-none text-[#5B3BEA] dark:text-[#B9A8FF]" aria-label={t('pinnedContact')} />
              )}
            </span>
            {phone && phone !== name && (
              <span className="block truncate text-xs tabular-nums text-gray-500 dark:text-gray-400">{phone}</span>
            )}
          </span>
        </div>

        {hasActions && (
          <div className="absolute right-2 top-2 flex items-center gap-0.5 rounded-lg bg-white/95 opacity-0 shadow-sm transition-opacity focus-within:opacity-100 group-hover:opacity-100 dark:bg-gray-800/95">
            {onOpenChat && <QuickAction icon={MessageCircle} label={t('ctOpenChat')} onClick={() => onOpenChat(contact)} />}
            {onViewCalls && <QuickAction icon={Phone} label={t('ctViewCalls')} onClick={() => onViewCalls(contact)} />}
            {onEdit && <QuickAction icon={Edit} label={t('ctEditDetails')} onClick={() => onEdit(contact)} />}
            {onDelete && <QuickAction icon={Trash2} label={t('ctDeleteContact')} onClick={() => onDelete(contact)} danger />}
          </div>
        )}

        {(tags.length > 0 || labels.length > 0) && (
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            {labels.slice(0, MAX_CHIPS).map((label) => (
              <LabelChip key={`label-${label.id}`} label={label} />
            ))}
            {labels.length > MAX_CHIPS && (
              <span className="text-xs text-gray-400">+{labels.length - MAX_CHIPS}</span>
            )}
            {tags.slice(0, MAX_CHIPS).map((tag) => (
              <TagChip key={`tag-${tag}`} tag={tag} color={tagColors?.[tag]} />
            ))}
            {tags.length > MAX_CHIPS && <span className="text-xs text-gray-400">+{tags.length - MAX_CHIPS}</span>}
          </div>
        )}
      </div>
    </li>
  );
};

export default ContactRow;
