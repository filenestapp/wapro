import React, { useEffect, useState } from 'react';
import { Check, Pencil, Trash2, X } from 'lucide-react';
import Modal from '../../../components/ui/Modal';
import Switch from '../../../components/ui/Switch';
import { tagLinks } from '../../../services/tagLinks';
import { useTranslation } from '../../../hooks/useTranslation';

const focus = 'outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] dark:focus-visible:ring-[#7C63F7]';
const iconButton = `inline-flex h-8 w-8 flex-none items-center justify-center rounded-lg text-gray-500 hover:bg-[#F3F0FF] hover:text-[#4A2BC9] dark:text-gray-300 dark:hover:bg-[#7C63F7]/20 dark:hover:text-[#B9A8FF] ${focus}`;
const textButton = `rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50 ${focus}`;

/** The person decides about people who are missing on one side. */
const ASKS = [
  { side: 'removed', text: 'ctTagLostThere', back: 'ctTagPutBack', go: 'ctTagRemoveToo' },
  { side: 'untagged', text: 'ctTagLostHere', back: 'ctTagPutBackHere', go: 'ctTagRemoveThere' },
];
const NAMES_SHOWN = 5;

/** One tag. While something is being saved its row waits. */
const TagRow = ({ tag, count, link, namesOf, canEdit, isKnown, isWhatsAppClosed, onRename, onColor, onLink, onAnswer, onDelete, t }) => {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async (action) => {
    setBusy(true);
    try {
      return await action();
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (await run(() => onRename(tag, draft))) setDraft(null);
  };
  const isLinked = Boolean(link?.on);

  return (
    <li className="py-2" aria-busy={busy}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <input
          type="color"
          value={/^#[0-9a-f]{6}$/i.test(tag.color || '') ? tag.color : '#6b7280'}
          disabled={!canEdit}
          onChange={(e) => onColor(tag, e.target.value)}
          aria-label={t('ctTagColor', { tag: tag.name })}
          className={`h-6 w-6 flex-none cursor-pointer rounded border-0 bg-transparent p-0 ${focus}`}
        />
        {draft === null ? (
          <span className="min-w-0 flex-1 truncate text-sm text-[#16132B] dark:text-gray-100">
            {tag.name}
            <span className="ml-2 text-xs tabular-nums text-gray-500 dark:text-gray-400">{count}</span>
          </span>
        ) : (
          <form className="flex min-w-0 flex-1 items-center gap-1" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <input
              autoFocus
              value={draft}
              disabled={busy}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setDraft(null); } }}
              aria-label={t('ctRenameTag', { tag: tag.name })}
              className="input-field min-w-0 flex-1 py-1 text-sm"
            />
            <button type="submit" disabled={busy || !draft.trim()} aria-label={t('save')} title={t('save')} className={iconButton}><Check className="h-4 w-4" aria-hidden="true" /></button>
            <button type="button" disabled={busy} onClick={() => setDraft(null)} aria-label={t('cancel')} title={t('cancel')} className={iconButton}><X className="h-4 w-4" aria-hidden="true" /></button>
          </form>
        )}
        <span className="flex flex-none items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
          <span aria-hidden="true">{t('ctAlsoInWhatsApp')}</span>
          <Switch
            size="sm"
            checked={isLinked}
            disabled={!canEdit || busy || !isKnown || (!isLinked && isWhatsAppClosed)}
            onChange={(on) => run(() => onLink(tag, on))}
            ariaLabel={t('ctAlsoInWhatsAppTag', { tag: tag.name })}
            className={focus}
          />
        </span>
        {canEdit && (
          <span className="flex flex-none items-center">
            <button type="button" disabled={busy} onClick={() => setDraft(tag.name)} aria-label={t('ctRenameTag', { tag: tag.name })} title={t('ctRenameTag', { tag: tag.name })} className={iconButton}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" disabled={busy} onClick={() => onDelete(tag)} aria-label={t('ctDeleteTag', { tag: tag.name })} title={t('ctDeleteTag', { tag: tag.name })} className={`${iconButton} hover:text-[#B42318] dark:hover:text-red-300`}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </span>
        )}
      </div>
      {link?.twin && (
        <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-[#FEF3C7] px-3 py-2 text-xs text-[#92400E] dark:bg-amber-900/30 dark:text-amber-200">
          <span className="min-w-[12rem] flex-1">{t('ctTagTwin', link.twin)}</span>
          <button type="button" disabled={busy} onClick={() => run(() => onLink(tag, false))} className={`${textButton} bg-white text-[#16132B] dark:bg-gray-700 dark:text-gray-100`}>{t('ctTagTwinApart')}</button>
          <button type="button" disabled={busy} onClick={() => run(() => onLink(tag, true, true))} className={`${textButton} bg-white text-[#16132B] dark:bg-gray-700 dark:text-gray-100`}>{t('ctTagTwinJoin')}</button>
        </div>
      )}
      {ASKS.map(({ side, text, back, go }) => link?.[side]?.length > 0 && (
        <div key={side} role="alert" className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-[#FEF3C7] px-3 py-2 text-xs text-[#92400E] dark:bg-amber-900/30 dark:text-amber-200">
          <span className="min-w-[12rem] flex-1">
            {t(text, { count: link[side].length })}
            {side === 'removed' && link.newChats > 0 && ` ${t('ctTagMaybeMoved', { count: link.newChats })}`}
            <span className="mt-0.5 block break-words opacity-80">{namesOf(link[side])}</span>
          </span>
          <button type="button" disabled={busy} onClick={() => run(() => onAnswer(tag, side, link[side], false))} className={`${textButton} bg-white text-[#16132B] dark:bg-gray-700 dark:text-gray-100`}>{t(back)}</button>
          <button type="button" disabled={busy} onClick={() => run(() => onAnswer(tag, side, link[side], true))} className={`${textButton} text-[#B42318] dark:text-red-300`}>{t(go)}</button>
        </div>
      ))}
      {link?.on && link.unknownChats > 0 && <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">{t('ctTagUnknownChats', { count: link.unknownChats })}</p>}
      {link?.on && link.noChat > 0 && <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">{t('ctTagNoChat', { count: link.noChat })}</p>}
      {(link?.isPending || link?.isRefused) && <p className="mt-1 text-xs text-[#B45309] dark:text-amber-300">{t(link.isPending ? 'ctTagPending' : 'ctTagRefused')}</p>}
    </li>
  );
};

/** Asks before a tag is deleted, and whether its label in WhatsApp goes too. */
const DeleteDialog = ({ tag, count, isLinked, onConfirm, onClose, t }) => {
  const [also, setAlso] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    setBusy(true);
    await onConfirm(tag, also);
    onClose();
  };
  return (
    <Modal
      isOpen
      size="sm"
      resizable={false}
      onClose={onClose}
      title={t('ctDeleteTag', { tag: tag.name })}
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className={`${textButton} text-sm text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-700`}>{t('cancel')}</button>
          <button type="button" onClick={confirm} disabled={busy} className={`${textButton} bg-[#B42318] text-sm text-white hover:bg-red-800`}>{t('delete')}</button>
        </div>
      )}
    >
      <p className="text-sm text-gray-700 dark:text-gray-200">{t('ctDeleteTagText', { count })}</p>
      {isLinked && (
        <label className="mt-4 flex cursor-pointer items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
          <input type="checkbox" checked={also} onChange={(e) => setAlso(e.target.checked)} className="h-4 w-4 rounded accent-[#5B3BEA]" />
          {t('ctDeleteTagAlso')}
        </label>
      )}
    </Modal>
  );
};

/** All tags: add, rename, colour, delete, and which ones are also kept in WhatsApp. */
const TagManager = ({ tags, contacts, links, canEdit, onAdd, onRename, onColor, onLink, onAnswer, onDelete }) => {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [deleting, setDeleting] = useState(null);
  useEffect(() => { tagLinks.refresh(); }, []);
  const count = (tag) => contacts.filter((contact) => contact.customData?.customTags?.includes(tag.name)).length;
  const namesOf = (ids) => ids.slice(0, NAMES_SHOWN)
    .map((id) => contacts.find((contact) => contact.id === id)?.contactInfo?.name || id.split('@')[0])
    .join(t('arListSeparator')) + (ids.length > NAMES_SHOWN ? '…' : '');
  const add = async (e) => {
    e.preventDefault();
    if (name.trim() && await onAdd(name)) setName('');
  };

  return (
    <section aria-label={t('ctManageTags')} className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
      <p className="text-xs text-gray-600 dark:text-gray-300">{t('ctTagsHint')}</p>
      {!links.isKnown && <p role="status" className="mt-1 text-xs text-gray-600 dark:text-gray-300">{t(links.isSignedOut ? 'ctTagLinkSignedOut' : 'ctTagLinkWaiting')}</p>}
      {links.isKnown && !links.isEditable && <p className="mt-1 text-xs text-[#B45309] dark:text-amber-300">{t('ctTagLinkNotEditable')}</p>}
      {canEdit && (
        <form onSubmit={add} className="mt-3 flex items-center gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} aria-label={t('enterNewTagName')} placeholder={t('enterNewTagName')} className="input-field min-w-0 flex-1 text-sm" />
          <button type="submit" disabled={!name.trim()} className="btn-primary disabled:opacity-50">{t('addTag')}</button>
        </form>
      )}
      {tags.length > 0 && (
        <ul className="mt-2 max-h-72 divide-y divide-gray-100 overflow-y-auto dark:divide-gray-700">
          {tags.map((tag) => (
            <TagRow
              key={tag.id}
              tag={tag}
              count={count(tag)}
              link={links.links[tag.id]}
              namesOf={namesOf}
              canEdit={canEdit}
              isKnown={links.isKnown}
              isWhatsAppClosed={links.isKnown && !links.isEditable}
              onRename={onRename}
              onColor={onColor}
              onLink={onLink}
              onAnswer={onAnswer}
              onDelete={setDeleting}
              t={t}
            />
          ))}
        </ul>
      )}
      {deleting && (
        <DeleteDialog tag={deleting} count={count(deleting)} isLinked={Boolean(links.links[deleting.id]?.on)} onConfirm={onDelete} onClose={() => setDeleting(null)} t={t} />
      )}
    </section>
  );
};

export default TagManager;
