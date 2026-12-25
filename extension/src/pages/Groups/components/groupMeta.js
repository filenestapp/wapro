import { formatNumber } from '../../../utils/localFormat';

/** The line under the name of a group. What WhatsApp has not said yet is left out. */
export const groupMeta = ({ memberCount, isMember, role, onlyAdminsSend }, t) => {
  if (isMember === false) return t('gpLeft');
  return [
    memberCount && t('gpPeople', { count: formatNumber(memberCount) }),
    role && t(`gpRole_${role}`),
    onlyAdminsSend !== undefined && t(onlyAdminsSend ? 'gpAdminsSend' : 'gpEveryoneSends'),
  ].filter(Boolean).join(' · ');
};
