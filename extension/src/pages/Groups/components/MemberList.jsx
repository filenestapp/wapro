import React, { useMemo, useState } from 'react';
import { formatNumber } from '../../../utils/localFormat';
import { avatarTone, initialOf } from '../../Contacts/contactsModel';
import { filterMembers, shownName, shownPhone } from '../groupsModel';

const outline = 'rounded-full border border-gray-300 px-4 py-1.5 text-sm font-medium text-[#4A2BC9] dark:border-gray-600 dark:text-[#B9A8FF]';

/** The members of a group. `members` is null while they are read. */
const MemberList = ({ members, failed, onRetry, onExport, t }) => {
  const [search, setSearch] = useState('');
  const [onlyCustomers, setOnlyCustomers] = useState(false);
  const shown = useMemo(() => filterMembers(members || [], search, onlyCustomers), [members, search, onlyCustomers]);
  const customerCount = (members || []).filter(({ customer }) => customer).length;

  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-[#16132B] dark:text-gray-100">{t('gpMembers')}</h3>
        {members && (
          <span className="text-xs text-gray-600 dark:text-gray-300">
            {t('gpMemberSummary', { count: formatNumber(members.length), customers: formatNumber(customerCount) })}
          </span>
        )}
        {customerCount > 0 && (
          <button type="button" onClick={onExport} className="ml-auto text-xs font-medium text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]">
            {t('gpExport')}
          </button>
        )}
      </div>

      {failed && (
        <div role="alert" className="flex flex-col items-start gap-3 text-sm text-gray-600 dark:text-gray-300">
          <p>{t('ctMembersFailed')}</p>
          <button type="button" onClick={onRetry} className="rounded-full bg-[#5B3BEA] px-4 py-1.5 font-medium text-white hover:bg-[#4A2BC9]">
            {t('ctMembersRetry')}
          </button>
        </div>
      )}
      {!failed && !members && <p role="status" className="text-sm text-gray-600 dark:text-gray-300">{t('gpMembersLoading')}</p>}

      {members && (
        <>
          {customerCount === 0 && (
            <div className="flex flex-col items-start gap-3 text-sm text-gray-600 dark:text-gray-300">
              <p>{t('gpNoCustomers')}</p>
              <button type="button" disabled className={`${outline} cursor-not-allowed opacity-50`}>{t('gpExport')}</button>
            </div>
          )}
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={t('gpMemberSearch')}
            placeholder={t('gpMemberSearch')}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-[#16132B] outline-none focus:border-[#5B3BEA] dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
          />
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#16132B] dark:text-gray-200">
            <input type="checkbox" checked={onlyCustomers} onChange={(e) => setOnlyCustomers(e.target.checked)} className="h-4 w-4 accent-[#5B3BEA]" />
            {t('gpOnlyCustomers')}
          </label>
          {shown.length === 0 && <p className="py-3 text-sm text-gray-600 dark:text-gray-300">{t('gpNoMembers')}</p>}
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
            {shown.map((member) => {
              const name = member.isMe ? t('gpMe') : shownName(member) || t('unknown');
              return (
                <li key={member.id} className="flex items-center gap-2.5 py-2.5">
                  <span className={`flex h-9 w-9 flex-none items-center justify-center rounded-full text-xs font-semibold ${avatarTone(name)}`} aria-hidden="true">
                    {initialOf(name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-[#16132B] dark:text-gray-100">{name}</span>
                    <span className="block truncate text-xs text-gray-500 dark:text-gray-400">{shownPhone(member) || t('ctNumberHidden')}</span>
                  </span>
                  {(member.isSuperAdmin || member.isAdmin) && (
                    <span className="flex-none text-xs text-gray-600 dark:text-gray-300">{t(member.isSuperAdmin ? 'gpOwner' : 'gpAdmin')}</span>
                  )}
                  {member.customer && (
                    <span className="flex-none rounded-full bg-[#F3F0FF] px-2 py-0.5 text-xs font-medium text-[#4A2BC9] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]">{t('gpCustomer')}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
};

export default MemberList;
