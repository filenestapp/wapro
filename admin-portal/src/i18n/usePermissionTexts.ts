import { useMemo } from 'react';
import { useIntl } from 'react-intl';

export interface PortalPermission {
  id: number;
  name: string;
  displayName: string;
  resource: string;
  action: string;
  description?: string;
}

const MODULE_PREFIX = 'permission.module.';

/** Readable names of portal permissions. An unknown one keeps the name from the server. */
export const usePermissionTexts = () => {
  const intl = useIntl();
  return useMemo(() => {
    const text = (id: string, fallback: string) => (id in intl.messages ? intl.formatMessage({ id }) : fallback);
    const moduleName = (resource: string) => text(`${MODULE_PREFIX}${resource}`, resource);
    const actionName = (permission: PortalPermission) =>
      text(`permission.action.${permission.action}`, permission.displayName || permission.action);
    const modules = Object.keys(intl.messages)
      .filter(id => id.startsWith(MODULE_PREFIX))
      .map(id => id.slice(MODULE_PREFIX.length))
      .map(value => ({ value, label: moduleName(value) }))
      .sort((left, right) => left.label.localeCompare(right.label, intl.locale));
    return { moduleName, actionName, modules };
  }, [intl]);
};
