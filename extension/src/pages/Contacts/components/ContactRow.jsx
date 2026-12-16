import React from 'react';
import { Pin } from 'lucide-react';
import { GetDisplayNameFromContact } from '../../../utils/functions';
import { avatarTone, initialOf } from '../contactsModel';
import TagChip from './TagChip';

/**
 * One line in the contact list: checkbox, avatar, name, phone and tags.
 * Clicking the line shows the contact on the right; the checkbox selects it.
 */
const ContactRow = ({ contact, active, selected, tagColors, onOpen, onToggleSelect, t }) => {
  const name = GetDisplayNameFromContact(contact.contactInfo, contact.id?.split('@')[0]);
  const phone = contact.contactInfo?.formattedPhone || contact.contactInfo?.phone || '';
  const tags = contact.customData?.customTags || [];
  const picture = contact.customData?.profilePicThumb;

  return (
    <li>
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
        className={`flex cursor-pointer items-center gap-3 rounded-xl px-2 py-2 outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] ${
          active
            ? 'bg-[#F3F0FF] dark:bg-[#7C63F7]/20'
            : 'hover:bg-gray-50 dark:hover:bg-gray-700/50'
        }`}
      >
        <input
          type="checkbox"
          checked={selected}
          onClick={(e) => e.stopPropagation()}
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
            {contact.contactInfo?.pin && <Pin className="h-3 w-3 flex-none text-gray-400" aria-label={t('pinnedContact')} />}
          </span>
          {phone && phone !== name && (
            <span className="block truncate text-xs text-gray-500 dark:text-gray-400">{phone}</span>
          )}
        </span>
        {tags.length > 0 && (
          <span className="hidden max-w-[45%] flex-none items-center gap-1 overflow-hidden sm:flex">
            {tags.slice(0, 2).map((tag) => (
              <TagChip key={tag} tag={tag} color={tagColors?.[tag]} />
            ))}
            {tags.length > 2 && <span className="text-xs text-gray-400">+{tags.length - 2}</span>}
          </span>
        )}
      </div>
    </li>
  );
};

export default ContactRow;
