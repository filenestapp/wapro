import React from 'react';
import { usePermissionTexts } from '../../i18n/usePermissionTexts';

/** Chosen permissions, one line for each module. */
const PermissionSummary: React.FC<{ names: string[] }> = ({ names }) => {
  const { moduleName, actionName } = usePermissionTexts();
  const modules = new Map<string, string[]>();
  for (const name of names) {
    const [resource, action = ''] = name.split(':');
    const label = action ? actionName({ id: 0, name, displayName: action, resource, action }) : name;
    modules.set(resource, [...(modules.get(resource) || []), label]);
  }
  if (modules.size === 0) return <>-</>;
  return (
    <ul className="portal-details__list">
      {Array.from(modules, ([resource, actions]) => (
        <li key={resource}><strong>{moduleName(resource)}</strong> <span className="portal-record__meta">{actions.join(', ')}</span></li>
      ))}
    </ul>
  );
};

export default PermissionSummary;
