import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Form, Input, Spin, Switch, Tabs } from 'antd';
import apiService from '../services/api';
import TeamActions from '../components/TeamActions';
import { useAuth } from '../contexts/AuthContext';
import { useT } from '../i18n/useT';
import PageHeader from '../components/portal/PageHeader';
import FilterToolbar from '../components/portal/FilterToolbar';
import TenantSelect from '../components/portal/TenantSelect';

const { TextArea } = Input;

// The settings of tenant 0 apply to every workspace without its own.
const ALL_WORKSPACES = 0;

const jsonFields = [
  { key: 'messageTemplates', labelId: 'nav.user-messages', placeholder: '[{"id":"welcome","template":"Welcome","content":"Hello"}]' },
  { key: 'knowledgeBase', labelId: 'nav.user-knowledge', placeholder: '[{"id":"faq-hours","title":"Business hours","answer":"9 AM - 6 PM"}]' },
  { key: 'tasks', labelId: 'nav.user-todos', placeholder: '[{"id":"follow-up","title":"Follow up customer","completed":false}]' },
  { key: 'flows', labelId: 'nav.user-workflows', placeholder: '[{"id":"quote-flow","name":"Quote Flow","action":{"actionId":"act_...","contextCount":0},"label":"frontend"}]' },
  { key: 'plugins', labelId: 'publicConfig.plugins', placeholder: '[{"id":"crm","name":"CRM","actionId":"act_..."}]' },
] as const;

type JsonKey = typeof jsonFields[number]['key'];
type FormValues = { enabled: boolean; allowedContactIds: string; allowedIps: string } & Record<JsonKey, string>;
type PublicConfig = { enabled?: boolean; allowedContactIds?: string[] | null; allowedIps?: string[] | null } & Partial<Record<JsonKey, unknown>>;

const formatJSON = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return '[]';
  if (typeof value !== 'string') return JSON.stringify(value, null, 2);
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
};

/** Null when the text is not a JSON list. An empty text is an empty list. */
const parseList = (value?: string): unknown[] | null => {
  if (!value?.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const parseLines = (value?: string): string[] =>
  (value || '').split(/\r?\n|,/).map(item => item.trim()).filter(Boolean);

const toForm = (config: PublicConfig): FormValues => ({
  enabled: config.enabled === true,
  allowedContactIds: (config.allowedContactIds || []).join('\n'),
  allowedIps: (config.allowedIps || []).join('\n'),
  ...(Object.fromEntries(jsonFields.map(({ key }) => [key, formatJSON(config[key])])) as Record<JsonKey, string>),
});

const TenantPublicConfigManagement: React.FC = () => {
  const t = useT();
  const { message } = App.useApp();
  const [form] = Form.useForm<FormValues>();
  const { hasPermission, isSuperAdmin, tenantScopeId } = useAuth();
  const [chosen, setChosen] = useState<string | null>(null);
  const tenantId = isSuperAdmin ? Number(chosen) || ALL_WORKSPACES : tenantScopeId;
  // The workspace whose settings the form shows. Only these can be saved.
  const [loadedTenantId, setLoadedTenantId] = useState<number | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<string>(jsonFields[0].key);
  const latestLoad = useRef(0);

  const loadConfig = useCallback(async () => {
    if (tenantId === undefined) return;
    const load = ++latestLoad.current;
    setLoadedTenantId(null);
    setLoadFailed(false);
    form.resetFields();
    try {
      const config = await apiService.getTenantPublicConfig(tenantId);
      if (load !== latestLoad.current) return;
      form.setFieldsValue(toForm(config));
      setLoadedTenantId(tenantId);
    } catch {
      if (load === latestLoad.current) setLoadFailed(true);
    }
  }, [form, tenantId]);

  useEffect(() => {
    loadConfig();
    return () => { latestLoad.current += 1; };
  }, [loadConfig]);

  const loaded = tenantId !== undefined && loadedTenantId === tenantId;

  const handleSave = async (values: FormValues) => {
    if (!loaded || saving) return;
    const load = latestLoad.current;
    setSaving(true);
    try {
      const saved = await apiService.updateTenantPublicConfig(tenantId, {
        enabled: values.enabled === true,
        allowedContactIds: parseLines(values.allowedContactIds),
        allowedIps: parseLines(values.allowedIps),
        ...Object.fromEntries(jsonFields.map(({ key }) => [key, parseList(values[key])])),
      });
      message.success(t('common.saved'));
      // The form can show another workspace by now.
      if (load === latestLoad.current) form.setFieldsValue({ ...toForm(saved), enabled: values.enabled });
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('common.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const tidy = (key: JsonKey) => {
    const list = parseList(form.getFieldValue(key));
    if (list) form.setFieldValue(key, formatJSON(list));
    else form.validateFields([key]).catch(() => undefined);
  };

  return (
    <div className="portal-responsive-page">
      <PageHeader
        title={t('nav.public-config')}
        description={t('publicConfig.help')}
        actions={hasPermission('tenant_public_configs:update') && (
          <Button type="primary" loading={saving} disabled={!loaded} onClick={() => form.submit()}>{t('common.save')}</Button>
        )}
      />
      {isSuperAdmin && <FilterToolbar controls={<TenantSelect value={chosen} onChange={setChosen} />} />}
      {loadFailed && (
        <Alert
          type="error"
          showIcon
          message={t('publicConfig.loadFailed')}
          action={<Button size="small" onClick={loadConfig}>{t('publicConfig.retry')}</Button>}
        />
      )}
      <Spin spinning={!loaded && !loadFailed}>
        <Form
          form={form}
          layout="vertical"
          disabled={!loaded}
          className="portal-card portal-form-card"
          onFinish={handleSave}
          onFinishFailed={({ errorFields }) => {
            const field = errorFields[0]?.name[0];
            if (jsonFields.some(({ key }) => key === field)) setTab(String(field));
          }}
          initialValues={toForm({})}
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
            <Form.Item name="allowedContactIds" label={t('publicConfig.contacts')} extra={t('publicConfig.contacts.help')}>
              <TextArea rows={3} placeholder={'6590000000@c.us\n6590000001'} />
            </Form.Item>
            <Form.Item name="allowedIps" label={t('publicConfig.ips')} extra={t('publicConfig.ips.help')}>
              <TextArea rows={3} placeholder={'203.0.113.10\n10.0.0.0/24'} />
            </Form.Item>
          </div>
          <Tabs
            activeKey={tab}
            onChange={setTab}
            items={jsonFields.map(({ key, labelId, placeholder }) => ({
              key,
              label: t(labelId),
              forceRender: true,
              children: (
                <>
                  <Form.Item
                    name={key}
                    label={(
                      <span>
                        {t('publicConfig.list')} <Button type="link" size="small" onClick={() => tidy(key)}>{t('publicConfig.tidy')}</Button>
                      </span>
                    )}
                    rules={[{
                      validator: (_, value) => (parseList(value) ? Promise.resolve() : Promise.reject(new Error(t('publicConfig.notList')))),
                    }]}
                  >
                    <TextArea rows={14} placeholder={placeholder} className="portal-code" spellCheck={false} />
                  </Form.Item>
                  {(key === 'flows' || key === 'plugins') && tenantId !== undefined && <TeamActions tenantId={tenantId} />}
                </>
              ),
            }))}
          />
        </Form>
      </Spin>
    </div>
  );
};

export default TenantPublicConfigManagement;
