import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Form, Input, Modal, Select, Spin, Switch, Tabs, Tag, type TableProps } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import apiService from '../services/api';
import PublicConfigItemDialog from '../components/PublicConfigItemDialog';
import TeamActions, { TeamActionsNotice, useTeamActions } from '../components/TeamActions';
import { useAuth } from '../contexts/AuthContext';
import { useErrorText } from '../i18n/errorText';
import { useFormat, useT } from '../i18n/useT';
import DataTableFrame from '../components/portal/DataTableFrame';
import FilterToolbar from '../components/portal/FilterToolbar';
import PageHeader from '../components/portal/PageHeader';
import RowActions, { type RowAction } from '../components/portal/RowActions';
import StatusBadge from '../components/portal/StatusBadge';
import TenantSelect from '../components/portal/TenantSelect';
import {
  ChangedMeanwhile, ItemRefused, TitleTaken, accessOf, addItem, readConfig, replaceAccess, replaceItem, replaceList, sameValue, saveChange,
  type Access, type Change, type Config,
} from './publicConfigChanges';
import {
  answersWithFlow, applyFields, flowTypeOf, isAddressEntry, isScheduled, isSpecialContent, itemId, itemKinds, newId, repeatedIds, repeatedTitles, toFields, toItems,
  toUserEntry, usedActions, withIds,
  type ConfigItem, type ItemFields, type ItemKind,
} from './publicConfigItems';

// The settings of tenant 0 apply to every workspace without its own.
const ALL_WORKSPACES = 0;

interface Editing {
  /** What the dialog was opened with. Undefined adds a new entry. */
  item?: ConfigItem;
  /** The entry that saving replaces: the newest one when others changed it meanwhile, null when they deleted it. */
  target?: ConfigItem | null;
  /** The ID of a new entry. It stays the same when saving is tried again. */
  id: string;
}

const emptyAccess: Access = { enabled: false, allowedContactIds: [], allowedIps: [] };

const kindLabels: Record<ItemKind, string> = {
  messageTemplates: 'nav.user-messages',
  knowledgeBase: 'nav.user-knowledge',
  tasks: 'nav.user-todos',
  flows: 'nav.user-workflows',
  plugins: 'publicConfig.plugins',
};

const TenantPublicConfigManagement: React.FC = () => {
  const t = useT();
  const format = useFormat();
  const errorText = useErrorText();
  const { message } = App.useApp();
  const { hasPermission, isSuperAdmin, tenantScopeId } = useAuth();
  const canEdit = hasPermission('tenant_public_configs:update');
  const [form] = Form.useForm<Access>();
  const [jsonForm] = Form.useForm<{ json: string }>();
  const [chosen, setChosen] = useState<string | null>(null);
  const tenantId = isSuperAdmin ? Number(chosen) || ALL_WORKSPACES : tenantScopeId;
  // The settings on the page and the workspace they belong to.
  const [shown, setShown] = useState<{ tenantId: number; config: Config } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [tab, setTab] = useState<ItemKind>('messageTemplates');
  const [editing, setEditing] = useState<Editing | null>(null);
  // The entries that saving the JSON replaces.
  const [jsonItems, setJsonItems] = useState<ConfigItem[] | null>(null);
  const jsonOpen = jsonItems !== null;
  const [userOptions, setUserOptions] = useState<{ value: string; label: string }[]>([]);
  const latestLoad = useRef(0);
  const teamActions = useTeamActions(tenantId);
  const canListUsers = hasPermission('users:list');

  const loadConfig = useCallback(async () => {
    if (tenantId === undefined) return;
    const load = ++latestLoad.current;
    setShown(null);
    setLoadFailed(false);
    form.resetFields();
    try {
      const config = readConfig(await apiService.getTenantPublicConfig(tenantId));
      if (load !== latestLoad.current) return;
      form.setFieldsValue(config);
      setShown({ tenantId, config });
    } catch {
      if (load === latestLoad.current) setLoadFailed(true);
    }
  }, [form, tenantId]);

  useEffect(() => {
    loadConfig();
    return () => { latestLoad.current += 1; };
  }, [loadConfig]);

  // Names to choose from. Any other user can still be typed.
  useEffect(() => {
    let current = true;
    setUserOptions([]);
    if (tenantId && canListUsers) {
      apiService.getUsers(1, 100, String(tenantId))
        .then(({ data }) => {
          if (!current) return;
          setUserOptions((data || []).filter(user => user.externalId).map(user => ({
            value: user.externalId,
            label: [user.displayName, user.phone || user.externalId].filter(Boolean).join(' · '),
          })));
        })
        .catch(() => undefined);
    }
    return () => { current = false; };
  }, [canListUsers, tenantId]);

  const config = shown && shown.tenantId === tenantId ? shown.config : null;
  const items = config?.[tab] || [];

  const actionName = (id?: string | null) => teamActions.actions.find(action => action.id === id)?.name;
  const actionMissing = (kind: ItemKind, item: ConfigItem) =>
    !teamActions.loading && !teamActions.failure && usedActions(kind, item).some(id => !actionName(id));

  const formAccess = (values: Partial<Access>): Access => ({
    enabled: values.enabled === true,
    allowedContactIds: [...new Set((values.allowedContactIds || []).map(entry => toUserEntry(entry) || entry))],
    allowedIps: [...new Set((values.allowedIps || []).map(entry => entry.trim()))],
  });

  const refusalText = ({ kind, item, reason }: ItemRefused) => {
    const name = toFields(kind, item).name || t('common.unnamed');
    if (tenantId === ALL_WORKSPACES && usedActions(kind, item).length > 0) return t('publicConfig.refused.global', { name });
    const original = reason instanceof Error ? reason.message : '';
    if (original.endsWith('is not a team action of this workspace')) {
      // Someone else can have deleted it since the page was opened.
      teamActions.retry();
      return t('publicConfig.refused.action', { name });
    }
    // Only the sentence of the server says which part is wrong. It is English on every page.
    const hint = errorText(reason, 'error.input');
    return t('publicConfig.refused', { name, reason: hint === original ? hint : `${hint} ${original}` });
  };

  /** `onChanged` gets the newest settings when others changed the same part, and returns what to tell. */
  const save = async (
    change: Change,
    { success = 'common.saved', ofForm = false, onChanged = () => 'publicConfig.changed' }: {
      success?: string; ofForm?: boolean; onChanged?: (latest: Config) => string;
    } = {},
  ): Promise<boolean> => {
    if (!config || tenantId === undefined || busy.current) return false;
    // Another workspace can be open when the answer arrives.
    const load = latestLoad.current;
    const show = (next: Config) => {
      setShown({ tenantId, config: next });
      const othersChanged = !sameValue(accessOf(next), accessOf(config));
      if (!ofForm && othersChanged && !sameValue(formAccess(form.getFieldsValue()), accessOf(config))) {
        message.warning(t('publicConfig.changed'));
      }
      if (ofForm || othersChanged) form.setFieldsValue(accessOf(next));
    };
    busy.current = true;
    setSaving(true);
    try {
      const next = await saveChange(apiService, tenantId, change);
      message.success(t(success));
      if (load === latestLoad.current) show(next);
      return true;
    } catch (error) {
      if (error instanceof ChangedMeanwhile && error.latest) {
        const isOpen = load === latestLoad.current;
        message.error(t(isOpen ? onChanged(error.latest) : 'publicConfig.changed'));
        if (isOpen) show(error.latest);
      } else if (error instanceof TitleTaken) {
        message.error(t('publicConfig.titleTaken'));
        // Someone else can have just added the other entry.
        if (error.latest && load === latestLoad.current) show(error.latest);
      } else {
        message.error(error instanceof ItemRefused ? refusalText(error) : errorText(error, 'common.saveFailed'));
      }
      return false;
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const saveItem = async (fields: ItemFields) => {
    if (!editing) return;
    const { item, target = item, id } = editing;
    const next = applyFields(tab, target || item || {}, fields, id);
    const onChanged = (latest: Config) => {
      const own = itemId(tab, next);
      const newest = latest[tab].find(entry => itemId(tab, entry) === own) || null;
      setEditing({ ...editing, target: newest });
      return newest ? 'publicConfig.changed.kept' : 'publicConfig.changed.deleted';
    };
    if (await save(target ? replaceItem(tab, target, next) : addItem(tab, next), { onChanged })) setEditing(null);
  };

  const saveAccess = (values: Access) => config && save(replaceAccess(config, formAccess(values)), { ofForm: true });

  const openJson = () => {
    jsonForm.setFieldsValue({ json: JSON.stringify(items, null, 2) });
    setJsonItems(items);
  };

  const saveJson = async ({ json }: { json: string }) => {
    const entries = toItems(json.trim());
    const onChanged = (latest: Config) => {
      setJsonItems(latest[tab]);
      return 'publicConfig.changed.kept';
    };
    if (!entries || !jsonItems) return;
    const next = withIds(tab, entries, newId);
    // Saving again must not give the new entries other IDs.
    jsonForm.setFieldsValue({ json: JSON.stringify(next, null, 2) });
    if (await save(replaceList(tab, jsonItems, next), { onChanged })) setJsonItems(null);
  };

  const nameOf = (item: ConfigItem) => toFields(tab, item).name || t('common.unnamed');
  const describe = (item: ConfigItem): string => {
    const fields = toFields(tab, item);
    const content = isSpecialContent(fields.content) ? t('publicConfig.specialContent') : fields.content || '-';
    if (tab === 'knowledgeBase' && answersWithFlow(item)) return t('publicConfig.answerFlow');
    if (tab === 'tasks') return fields.dueDate ? format.dateTime(fields.dueDate) : '-';
    if (tab === 'plugins') return actionName(fields.actionId) || '-';
    if (tab !== 'flows') return content;
    if (fields.flowType === 'chart') return t('publicConfig.flow.chart');
    if (fields.flowType === 'action') return t('publicConfig.flow.runs', { name: actionName(fields.actionId) || '-' });
    if (!fields.templateId) return t('publicConfig.flow.sends', { text: content });
    const template = config?.messageTemplates.find(entry => itemId('messageTemplates', entry) === fields.templateId);
    return t('publicConfig.flow.sends', { text: template ? toFields('messageTemplates', template).name || '-' : t('publicConfig.templateMissing') });
  };

  const status = (item: ConfigItem) => {
    if (actionMissing(tab, item)) return <StatusBadge tone="danger" label={t('publicConfig.actionMissing')} />;
    const fields = toFields(tab, item);
    if (tab === 'tasks') return <StatusBadge tone={fields.completed ? 'success' : 'info'} label={t(fields.completed ? 'todos.done' : 'todos.open')} />;
    if (tab === 'flows') {
      if (isScheduled(item)) return <StatusBadge tone="info" label={t('publicConfig.flow.onSchedule')} />;
      return <StatusBadge tone={fields.inChat ? 'success' : 'default'} label={t(fields.inChat ? 'publicConfig.flow.shown' : 'publicConfig.flow.hidden')} />;
    }
    return <StatusBadge tone={fields.enabled ? 'success' : 'default'} label={t(fields.enabled ? 'common.active' : 'common.inactive')} />;
  };

  const rowActions = (item: ConfigItem) => {
    const name = nameOf(item);
    const { enabled } = toFields(tab, item);
    const actions: (RowAction | false)[] = [
      { key: 'edit', label: t('common.edit'), disabled: saving, onClick: () => setEditing({ item, id: newId() }) },
      enabled !== undefined && {
        key: 'toggle',
        label: t(enabled ? 'publicConfig.turnOff' : 'publicConfig.turnOn'),
        disabled: saving,
        onClick: () => save(replaceItem(tab, item, applyFields(tab, item, { ...toFields(tab, item), enabled: !enabled }, newId()))),
      },
      {
        key: 'delete',
        label: t('common.delete'),
        danger: true,
        disabled: saving,
        confirm: {
          title: t('common.deleteTitle', { name }),
          description: t(enabled === undefined ? 'publicConfig.delete.help' : 'publicConfig.delete.switchOff'),
        },
        onClick: () => save(replaceItem(tab, item, null), { success: 'common.deleted' }),
      },
    ];
    return <RowActions name={name} actions={actions} />;
  };

  const detailTitle: Record<ItemKind, string> = {
    messageTemplates: 'common.content',
    knowledgeBase: 'knowledge.answer',
    tasks: 'todos.dueDate',
    flows: 'publicConfig.flow.does',
    plugins: 'publicConfig.plugin.action',
  };
  const nameTitle = tab === 'knowledgeBase' ? 'knowledge.question' : tab === 'tasks' ? 'todos.todo' : 'common.name';

  const columns: NonNullable<TableProps<ConfigItem>['columns']> = [
    { title: t(nameTitle), key: 'name', render: (_, item) => <span className="portal-record__title portal-clamp">{nameOf(item)}</span> },
    { title: t(detailTitle[tab]), key: 'detail', render: (_, item) => <span className="portal-clamp">{describe(item)}</span> },
    tab === 'knowledgeBase'
      ? {
        title: t('nav.user-customTags'),
        key: 'tags',
        render: (_, item) => toFields(tab, item).tags?.map(tag => <Tag key={tag}>{tag}</Tag>),
      }
      : { title: t('common.status'), key: 'status', render: (_, item) => status(item) },
    ...(canEdit ? [{ title: t('common.actions'), key: 'actions', fixed: 'right' as const, render: (_: unknown, item: ConfigItem) => rowActions(item) }] : []),
  ];

  const needsActions = tab === 'flows' || tab === 'plugins';
  // Plugins always need a team action, and only a single workspace has them.
  const canAdd = !(tab === 'plugins' && tenantId === ALL_WORKSPACES);

  return (
    <div className="portal-responsive-page">
      <PageHeader title={t('nav.public-config')} description={t('publicConfig.help')} />
      {isSuperAdmin && <FilterToolbar controls={<TenantSelect value={chosen} onChange={setChosen} />} />}
      {loadFailed && (
        <Alert
          type="error"
          showIcon
          message={t('publicConfig.loadFailed')}
          action={<Button size="small" onClick={loadConfig}>{t('common.retry')}</Button>}
        />
      )}
      <Spin spinning={!config && !loadFailed}>
        <Form
          form={form}
          layout="vertical"
          disabled={!config || !canEdit || saving}
          className="portal-card portal-form-card portal-section-gap"
          onFinish={saveAccess}
          initialValues={emptyAccess}
        >
          <Form.Item
            name="enabled"
            label={t('publicConfig.enabled')}
            extra={t(tenantId === ALL_WORKSPACES ? 'publicConfig.enabled.all' : 'publicConfig.enabled.one')}
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
          <div className="portal-form-pair">
            <Form.Item
              name="allowedContactIds"
              label={t('publicConfig.contacts')}
              extra={t('publicConfig.contacts.help')}
              rules={[{
                validator: (_, value?: string[]) => {
                  const wrong = (value || []).filter(entry => 
                    !toUserEntry(entry) && !config?.allowedContactIds.includes(entry) && !userOptions.some(option => option.value === entry));
                  return wrong.length ? Promise.reject(new Error(t('publicConfig.contacts.invalid', { values: wrong.join(', ') }))) : Promise.resolve();
                },
              }]}
            >
              <Select
                mode="tags"
                tokenSeparators={[',', '，', '\n', ';']}
                optionFilterProp="label"
                options={userOptions}
                placeholder={t('publicConfig.contacts.all')}
                notFoundContent={t('publicConfig.contacts.type')}
              />
            </Form.Item>
            <Form.Item
              name="allowedIps"
              label={t('publicConfig.ips')}
              extra={t('publicConfig.ips.help')}
              rules={[{
                validator: (_, value?: string[]) => {
                  const wrong = (value || []).filter(entry => !isAddressEntry(entry));
                  return wrong.length ? Promise.reject(new Error(t('publicConfig.ips.invalid', { values: wrong.join(', ') }))) : Promise.resolve();
                },
              }]}
            >
              <Select
                mode="tags"
                tokenSeparators={[',', '，', '\n', ';', ' ']}
                open={false}
                suffixIcon={null}
                placeholder={t('publicConfig.ips.all')}
              />
            </Form.Item>
          </div>
          {canEdit && <Button type="primary" htmlType="submit" loading={saving && !editing && !jsonOpen}>{t('common.save')}</Button>}
        </Form>

        <Tabs
          activeKey={tab}
          onChange={key => setTab(key as ItemKind)}
          items={itemKinds.map(kind => ({
            key: kind,
            label: config?.[kind].length ? `${t(kindLabels[kind])} (${format.number(config[kind].length)})` : t(kindLabels[kind]),
          }))}
        />
        <div className="portal-card-row portal-tab-intro">
          <span>{t(`publicConfig.${tab}.help`)}</span>
          {canEdit && (
            <span className="portal-row-actions">
              <Button type="link" disabled={!config || saving} onClick={openJson}>{t('publicConfig.json')}</Button>
              {canAdd && (
                <Button type="primary" icon={<PlusOutlined />} disabled={!config || saving} onClick={() => setEditing({ id: newId() })}>
                  {t(`publicConfig.${tab}.add`)}
                </Button>
              )}
            </span>
          )}
        </div>
        {needsActions && tenantId !== undefined && config && (
          <div className="portal-form-note"><TeamActionsNotice tenantId={tenantId} list={teamActions} /></div>
        )}
        <DataTableFrame<ConfigItem>
          dataSource={items}
          rowKey={item => items.indexOf(item)}
          columns={columns}
          failed={loadFailed}
          emptyTitle={t('publicConfig.empty')}
          emptyDescription={t(canAdd ? 'publicConfig.empty.help' : 'publicConfig.empty.plugins')}
          pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }}
          mobileCard={item => (
            <>
              <div className="portal-card-row">
                <span className="portal-record__title">{nameOf(item)}</span>
                {tab !== 'knowledgeBase' && status(item)}
              </div>
              <span className="portal-clamp-lines">{describe(item)}</span>
              {canEdit && rowActions(item)}
            </>
          )}
        />
      </Spin>
      {tenantId !== undefined && (
        <PublicConfigItemDialog
          kind={tab}
          item={editing?.item}
          open={editing !== null}
          tenantId={tenantId}
          templates={config?.messageTemplates || []}
          teamActions={teamActions}
          saving={saving}
          onCancel={() => setEditing(null)}
          onSave={saveItem}
        />
      )}
      <Modal
        title={t('publicConfig.json.title', { name: t(kindLabels[tab]) })}
        open={jsonOpen}
        width={720}
        onCancel={() => setJsonItems(null)}
        onOk={() => jsonForm.submit()}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={saving}
        cancelButtonProps={{ disabled: saving }}
        closable={!saving}
        maskClosable={false}
        keyboard={!saving}
        forceRender
      >
        <Form form={jsonForm} layout="vertical" disabled={saving} onFinish={saveJson}>
          <Form.Item
            name="json"
            extra={t('publicConfig.json.help')}
            rules={[{
              validator: (_, value?: string) => {
                const entries = toItems(value?.trim());
                if (!entries) return Promise.reject(new Error(t('publicConfig.notList')));
                const repeated = repeatedIds(tab, entries);
                if (repeated.length) return Promise.reject(new Error(t('publicConfig.repeatedIds', { ids: repeated.join(', ') })));
                const titles = tab === 'knowledgeBase' ? repeatedTitles(entries) : [];
                return titles.length ? Promise.reject(new Error(t('publicConfig.repeatedTitles', { titles: titles.join(', ') }))) : Promise.resolve();
              },
            }]}
          >
            <Input.TextArea rows={14} className="portal-code" spellCheck={false} aria-label={t('publicConfig.json')} />
          </Form.Item>
        </Form>
        {needsActions && teamActions.actions.length > 0 && <TeamActions list={teamActions} />}
      </Modal>
    </div>
  );
};

export default TenantPublicConfigManagement;
