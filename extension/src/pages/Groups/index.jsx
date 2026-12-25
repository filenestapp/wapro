import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useExtensionPermissions } from '../../contexts/ExtensionPermissionContext';
import { useNotification } from '../../contexts/NotificationContext';
import { useTranslation } from '../../hooks/useTranslation';
import { contactService } from '../../services/contactService';
import whatsappService from '../../services/whatsapp';
import { debugLogger } from '../../utils/debug';
import { formatNumber } from '../../utils/localFormat';
import ContactModal from '../Contacts/components/ContactModal';
import { BULK_PRESELECT_KEY } from '../Contacts/contactsModel';
import { useCustomTags } from '../Contacts/hooks/useCustomTags';
import AskDialog from './components/AskDialog';
import GroupDetail from './components/GroupDetail';
import GroupRow from './components/GroupRow';
import { csvFileName, customersCsv, filterGroups } from './groupsModel';
import { useCloudSyncOn, useGroups, useMembers } from './hooks';

const FILTER_KEYS = [['all', 'gpFilterAll'], ['admin', 'gpFilterAdmin'], ['send', 'gpFilterSend'], ['sync', 'gpFilterSync']];

const download = (content, name) => {
  // The mark at the start makes spreadsheets read the names in every language.
  const url = URL.createObjectURL(new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};

/** The user's WhatsApp groups. Nothing here changes a group in WhatsApp. */
const Groups = ({ onPageChange }) => {
  const { t } = useTranslation();
  const { showAlert } = useNotification();
  const { hasOperation } = useExtensionPermissions();
  const { groups, customers, loading, failed, reload, updateInfo, setSynced } = useGroups();
  const cloudSyncOn = useCloudSyncOn();
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(null);
  const [dialog, setDialog] = useState(null); // 'sync' or 'export', for the group that is open
  const [editing, setEditing] = useState(null);

  const setNothing = useCallback(() => {}, []);
  const { customTags, tagColors, loadCustomTags, addTag } = useCustomTags(setNothing, showAlert, t);
  useEffect(() => { loadCustomTags(); }, [loadCustomTags]);

  const shown = useMemo(() => filterGroups(groups, filter, search), [groups, filter, search]);
  const open = groups.find(({ id }) => id === openId);
  const { members, failed: membersFailed, retry } = useMembers(open?.id, customers, updateInfo);
  const customerCount = (members || []).filter(({ customer }) => customer).length;

  const close = useCallback(() => setOpenId(null), []);
  const openGroup = (id) => { setDialog(null); setOpenId(id); };

  const canSync = hasOperation('contacts:sync');
  const changeSync = async (on) => {
    setDialog(null);
    if (on && !canSync) return; // it can be taken away while the question is open
    try {
      await setSynced(open.id, on);
    } catch (error) {
      debugLogger.error('Failed to save whether a group is synced:', error);
      showAlert({ title: t('error'), message: t('gpSyncFailed'), type: 'error' });
    }
  };
  const openChat = () => whatsappService.request('OPEN_CHAT', { contactId: open.id })
    .catch((error) => debugLogger.error('Failed to open chat:', error));
  const addToBulk = () => {
    sessionStorage.setItem(BULK_PRESELECT_KEY, JSON.stringify([open.id]));
    onPageChange?.('bulk-message');
  };
  const editTags = async () => {
    // As it is stored: the list can still have older tags.
    setEditing(await contactService.get(open.id) ?? open.contact);
  };
  const exportCustomers = () => {
    setDialog(null);
    download(customersCsv(members), csvFileName(open.name));
  };

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#FAF9FF] dark:bg-gray-900">
      <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
        <header className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold text-[#16132B] dark:text-gray-50">{t('gpTitle')}</h1>
          {!loading && !failed && (
            <span className="text-sm text-gray-600 dark:text-gray-300">
              {t('gpCount', { count: formatNumber(groups.length), synced: formatNumber(groups.filter(({ isSynced }) => isSynced).length) })}
            </span>
          )}
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={t('gpSearch')}
            placeholder={t('gpSearch')}
            className="ml-auto w-60 max-w-full rounded-full border border-gray-300 bg-white px-4 py-2 text-sm text-[#16132B] outline-none focus:border-[#5B3BEA] dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
          />
        </header>
        <div role="group" aria-label={t('gpFilters')} className="flex flex-wrap gap-2">
          {FILTER_KEYS.map(([id, key]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-medium ${
                filter === id
                  ? 'border-[#5B3BEA] bg-[#5B3BEA] text-white'
                  : 'border-gray-300 bg-white text-gray-700 hover:border-[#5B3BEA] dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200'
              }`}
            >
              {t(key)}
            </button>
          ))}
        </div>
        {loading && <p role="status" className="py-6 text-center text-sm text-gray-600 dark:text-gray-300">{t('loading')}</p>}
        {failed && (
          <div role="alert" className="flex flex-col items-center gap-3 py-6 text-sm text-gray-600 dark:text-gray-300">
            <p>{t('gpLoadFailed')}</p>
            <button type="button" onClick={reload} className="rounded-full bg-[#5B3BEA] px-4 py-1.5 font-medium text-white hover:bg-[#4A2BC9]">{t('ctMembersRetry')}</button>
          </div>
        )}
        {!loading && !failed && shown.length === 0 && <p className="py-6 text-center text-sm text-gray-600 dark:text-gray-300">{t('gpEmpty')}</p>}
        <ul className="flex flex-col gap-2.5">
          {shown.map((group) => <GroupRow key={group.id} group={group} active={group.id === openId} tagColors={tagColors} onOpen={openGroup} t={t} />)}
        </ul>
      </div>

      {open && <div className="absolute inset-0 z-20 bg-[#16132B]/20 xl:hidden" onClick={close} aria-hidden="true" />}
      {open && (
        <aside
          className="absolute inset-y-0 right-0 z-30 flex w-[400px] max-w-full flex-col border-l border-gray-100 bg-white shadow-2xl xl:static xl:z-auto xl:flex-none xl:shadow-none dark:border-gray-800 dark:bg-gray-800"
          aria-label={t('gpDetails')}
        >
          <GroupDetail
            group={open}
            tagColors={tagColors}
            members={members}
            membersFailed={membersFailed}
            cloudSyncOn={cloudSyncOn}
            canSync={canSync}
            canUpdate={hasOperation('contacts:update')}
            closeOnEscape={!dialog && !editing}
            onClose={close}
            onOpenChat={openChat}
            onAddToBulk={addToBulk}
            onEditTags={editTags}
            onToggleSync={(on) => (on ? setDialog('sync') : changeSync(false))}
            onOpenSettings={() => onPageChange?.('settings')}
            onRetryMembers={retry}
            onExport={() => setDialog('export')}
            t={t}
          />
        </aside>
      )}

      {open && dialog === 'sync' && (
        <AskDialog title={t('gpAskTitle')} lines={[t('gpAskAll'), t('gpAskSeen')]} okText={t('gpAskOk')} onOk={() => changeSync(true)} onClose={() => setDialog(null)} t={t} />
      )}
      {open && dialog === 'export' && customerCount > 0 && (
        <AskDialog
          title={t('gpExport')}
          lines={[t('gpExportCount', { name: open.name, count: formatNumber(customerCount) }), t('gpExportWhat')]}
          okText={t('gpExportOk')}
          onOk={exportCustomers}
          onClose={() => setDialog(null)}
          t={t}
        />
      )}
      {editing && (
        <ContactModal
          contact={editing}
          customTags={customTags}
          contactService={contactService}
          showAlert={showAlert}
          onClose={() => setEditing(null)}
          onSave={() => { setEditing(null); reload(); loadCustomTags(); }}
          onAddTag={addTag}
        />
      )}
    </div>
  );
};

export default Groups;
