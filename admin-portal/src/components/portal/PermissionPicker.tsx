import React, { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Collapse, Input, Spin, Tag } from 'antd';
import { CloseOutlined, SearchOutlined } from '@ant-design/icons';
import apiService from '../../services/api';
import { loadAll } from '../../services/loadAll';
import { useT } from '../../i18n/useT';
import { usePermissionTexts, type PortalPermission } from '../../i18n/usePermissionTexts';

interface PermissionPickerProps {
  /** Names of the chosen permissions. */
  value?: string[];
  onChange?: (value: string[]) => void;
  id?: string;
}

/** Choose portal permissions by module. A form field: roles and API keys use it. */
const PermissionPicker: React.FC<PermissionPickerProps> = ({ value = [], onChange, id }) => {
  const t = useT();
  const { moduleName, actionName } = usePermissionTexts();
  const [permissions, setPermissions] = useState<PortalPermission[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let current = true;
    setFailed(false);
    loadAll<PortalPermission>((page, pageSize) => apiService.getPermissions(page, pageSize))
      .then(all => { if (current) setPermissions(all); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [attempt]);

  const groups = useMemo(() => {
    const search = query.trim().toLowerCase();
    const byModule = new Map<string, PortalPermission[]>();
    for (const permission of permissions || []) {
      const texts = [moduleName(permission.resource), actionName(permission), permission.name, permission.displayName];
      if (search && !texts.some(text => text?.toLowerCase().includes(search))) continue;
      byModule.set(permission.resource, [...(byModule.get(permission.resource) || []), permission]);
    }
    return Array.from(byModule, ([key, items]) => ({ key, name: moduleName(key), items }))
      .sort((left, right) => left.name.localeCompare(right.name));
  }, [actionName, moduleName, permissions, query]);

  if (failed) {
    return (
      <div className="portal-permission-picker__empty">
        {t('common.loadFailed')} <Button type="link" size="small" onClick={() => setAttempt(attempt + 1)}>{t('common.retry')}</Button>
      </div>
    );
  }
  if (!permissions) return <div className="portal-permission-picker__empty"><Spin /></div>;

  const chosen = new Set(value);
  const all = permissions.map(permission => permission.name);
  const shown = groups.flatMap(group => group.items.map(item => item.name));
  // Saved names that the list does not know, such as "contacts:*". They are removed one by one.
  const other = value.filter(name => !all.includes(name));
  const set = (names: string[], on: boolean) => {
    const next = new Set(value);
    names.forEach(name => (on ? next.add(name) : next.delete(name)));
    onChange?.(Array.from(next));
  };

  return (
    <div className="portal-permission-picker" id={id}>
      <div className="portal-permission-picker__bar">
        <Input
          prefix={<SearchOutlined />}
          placeholder={t('permissions.search')}
          aria-label={t('permissions.search')}
          value={query}
          onChange={event => setQuery(event.target.value)}
          onPressEnter={event => event.preventDefault()}
          allowClear
        />
        <span className="portal-record__meta">{t('permissions.chosen', { count: value.length })}</span>
        {query.trim() ? (
          // During a search the buttons change only what is on the screen.
          <>
            <Button size="small" type="link" disabled={shown.every(name => chosen.has(name))} onClick={() => set(shown, true)}>
              {t('permissions.chooseShown')}
            </Button>
            <Button size="small" type="link" disabled={!shown.some(name => chosen.has(name))} onClick={() => set(shown, false)}>
              {t('permissions.clearShown')}
            </Button>
          </>
        ) : (
          <>
            <Button size="small" type="link" onClick={() => set(all, true)}>{t('permissions.chooseAll')}</Button>
            <Button size="small" type="link" disabled={value.length === 0} onClick={() => onChange?.([])}>{t('permissions.clear')}</Button>
          </>
        )}
      </div>
      {other.length > 0 && (
        <div className="portal-permission-picker__other">
          {t('permissions.other')} {other.map(name => (
            <Tag key={name} className="portal-code">
              {name}
              <button
                type="button"
                className="portal-permission-picker__remove"
                aria-label={t('permissions.remove', { name })}
                onClick={() => set([name], false)}
              >
                <CloseOutlined />
              </button>
            </Tag>
          ))}
        </div>
      )}
      {groups.length === 0 && <div className="portal-permission-picker__empty">{t('common.empty.help')}</div>}
      <Collapse
        size="small"
        ghost
        className="portal-permission-picker__groups"
        items={groups.map(({ key, name, items }) => {
          const names = items.map(item => item.name);
          const count = names.filter(item => chosen.has(item)).length;
          return {
            key,
            label: (
              <span className="portal-permission-picker__module">
                <span onClick={event => event.stopPropagation()}>
                  <Checkbox
                    aria-label={name}
                    checked={count === names.length}
                    indeterminate={count > 0 && count < names.length}
                    onChange={event => set(names, event.target.checked)}
                  />
                </span>
                <span>{name}</span>
                <span className="portal-record__meta">{count}/{names.length}</span>
              </span>
            ),
            children: (
              <div className="portal-check-grid">
                {items.map(item => (
                  <Checkbox
                    key={item.name}
                    checked={chosen.has(item.name)}
                    onChange={event => set([item.name], event.target.checked)}
                  >
                    {actionName(item)}
                  </Checkbox>
                ))}
              </div>
            ),
          };
        })}
      />
    </div>
  );
};

export default PermissionPicker;
