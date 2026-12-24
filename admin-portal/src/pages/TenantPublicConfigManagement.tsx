import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Form,
  Input,
  Row,
  Select,
  Space,
  Switch,
  Tabs,
  Typography,
  message,
} from 'antd';
import { CloudSyncOutlined, SaveOutlined } from '@ant-design/icons';
import { useIntl } from 'react-intl';
import apiService from '../services/api';
import TeamActions from '../components/TeamActions';
import { useAuth } from '../contexts/AuthContext';

const { TextArea } = Input;

const emptyArrayText = '[]';

const jsonFields = [
  {
    key: 'messageTemplates',
    label: 'Message Templates',
    placeholder: '[{"id":"welcome","template":"Welcome","content":"Hello"}]',
  },
  {
    key: 'knowledgeBase',
    label: 'Knowledge Base',
    placeholder: '[{"id":"faq-hours","title":"Business hours","answer":"9 AM - 6 PM"}]',
  },
  {
    key: 'tasks',
    label: 'Tasks',
    placeholder: '[{"id":"follow-up","title":"Follow up customer","completed":false}]',
  },
  {
    key: 'flows',
    label: 'Flows',
    placeholder: '[{"id":"quote-flow","name":"Quote Flow","action":{"actionId":"act_...","contextCount":0},"label":"frontend"}]',
  },
  {
    key: 'plugins',
    label: 'Plugins',
    placeholder: '[{"id":"crm","name":"CRM","actionId":"act_..."}]',
  },
];

const formatJSON = (value: any): string => {
  if (value == null) return emptyArrayText;
  if (typeof value === 'string') {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value || emptyArrayText;
    }
  }
  return JSON.stringify(value, null, 2);
};

const parseJSONArray = (label: string, value: string): any[] => {
  const trimmed = (value || '').trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed);
  if (!Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON array`);
  }
  return parsed;
};

const parseLines = (value?: string): string[] => {
  return (value || '')
    .split(/\r?\n|,/)
    .map(item => item.trim())
    .filter(Boolean);
};

const TenantPublicConfigManagement: React.FC = () => {
  const intl = useIntl();
  const [form] = Form.useForm();
  const { isSuperAdmin, tenantScopeId } = useAuth();
  const [tenants, setTenants] = useState<any[]>([]);
  const [selectedTenantId, setSelectedTenantId] = useState<number | null>(null);
  // The tenant whose settings the form shows. Only these can be saved.
  const [loadedTenantId, setLoadedTenantId] = useState<number | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const latestLoad = useRef(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    loadTenants();
  }, [isSuperAdmin, tenantScopeId]);

  useEffect(() => {
    if (selectedTenantId !== null) {
      loadConfig(selectedTenantId);
    }
  }, [selectedTenantId]);

  const tenantOptions = useMemo(() => (
    [
      ...(isSuperAdmin ? [{
        value: 0,
        label: 'All Tenants (Global #0)',
      }] : []),
      ...tenants.map(tenant => ({
        value: tenant.id,
        label: `${tenant.name || tenant.code} (#${tenant.id})`,
      })),
    ]
  ), [isSuperAdmin, tenants]);

  const loadTenants = async () => {
    try {
      const response = await apiService.getTenants(1, 100);
      const list = response.data || [];
      setTenants(list);
      if (isSuperAdmin) {
        setSelectedTenantId(0);
      } else if (tenantScopeId) {
        setSelectedTenantId(tenantScopeId);
      } else if (list.length > 0) {
        setSelectedTenantId(list[0].id);
      }
    } catch (error: any) {
      message.error(error.message || 'Failed to load tenants');
    }
  };

  const loadConfig = async (tenantId: number) => {
    const load = ++latestLoad.current;
    setLoadedTenantId(null);
    setLoadFailed(false);
    form.resetFields();
    setLoading(true);
    try {
      const config = await apiService.getTenantPublicConfig(tenantId);
      if (load !== latestLoad.current) return;
      form.setFieldsValue({
        enabled: config.enabled || false,
        allowedContactIds: (config.allowedContactIds || []).join('\n'),
        allowedIps: (config.allowedIps || []).join('\n'),
        messageTemplates: formatJSON(config.messageTemplates),
        knowledgeBase: formatJSON(config.knowledgeBase),
        tasks: formatJSON(config.tasks),
        flows: formatJSON(config.flows),
        plugins: formatJSON(config.plugins),
      });
      setLoadedTenantId(tenantId);
    } catch (error: any) {
      if (load !== latestLoad.current) return;
      setLoadFailed(true);
      message.error(error.message || 'Failed to load public config');
    } finally {
      if (load === latestLoad.current) setLoading(false);
    }
  };

  const handleSave = async () => {
    if (selectedTenantId === null) {
      message.warning('Please select a tenant');
      return;
    }
    if (loadedTenantId !== selectedTenantId) return;
    const load = latestLoad.current;

    try {
      const values = await form.validateFields();
      const payload: any = {
        enabled: values.enabled === true,
        allowedContactIds: parseLines(values.allowedContactIds),
        allowedIps: parseLines(values.allowedIps),
      };

      for (const field of jsonFields) {
        payload[field.key] = parseJSONArray(field.label, values[field.key]);
      }

      setSaving(true);
      const saved = await apiService.updateTenantPublicConfig(selectedTenantId, payload);
      message.success('Public config saved');
      // The form can show another tenant by now.
      if (load !== latestLoad.current) return;
      form.setFieldsValue({
        ...values,
        allowedContactIds: (saved.allowedContactIds || []).join('\n'),
        allowedIps: (saved.allowedIps || []).join('\n'),
        messageTemplates: formatJSON(saved.messageTemplates),
        knowledgeBase: formatJSON(saved.knowledgeBase),
        tasks: formatJSON(saved.tasks),
        flows: formatJSON(saved.flows),
        plugins: formatJSON(saved.plugins),
      });
    } catch (error: any) {
      message.error(error.message || 'Failed to save public config');
    } finally {
      setSaving(false);
    }
  };

  const formatField = (fieldKey: string) => {
    const value = form.getFieldValue(fieldKey);
    try {
      form.setFieldValue(fieldKey, formatJSON(JSON.parse(value || emptyArrayText)));
    } catch (error: any) {
      message.error(error.message || 'Invalid JSON');
    }
  };

  return (
    <Space className="portal-responsive-page" direction="vertical" size={16} style={{ width: '100%' }}>
      <Row justify="space-between" align="middle">
        <Col>
          <Typography.Title level={3} style={{ margin: 0 }}>
            <CloudSyncOutlined /> Tenant Public Config
          </Typography.Title>
          <Typography.Text type="secondary">
            Configure shared data pushed to extension clients every 10 minutes. Tenant #0 is the global default for all tenants.
          </Typography.Text>
        </Col>
        <Col>
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={saving}
            disabled={selectedTenantId === null || loadedTenantId !== selectedTenantId}
            onClick={handleSave}
          >
            Save
          </Button>
        </Col>
      </Row>

      <Alert
        type="info"
        showIcon
        message="Scope controls"
        description="Tenant #0 applies to all tenants unless a tenant-specific enabled config is available. Leave contact IDs and IPs empty to apply to all authenticated users in scope. Contact matching supports WhatsApp external ID, phone, and values without @c.us/@lid. IP entries support exact IP or CIDR."
      />

      {loadFailed && selectedTenantId !== null && (
        <Alert
          type="error"
          showIcon
          message={intl.formatMessage({ id: 'publicConfig.loadFailed' })}
          action={(
            <Button size="small" onClick={() => loadConfig(selectedTenantId)}>
              {intl.formatMessage({ id: 'publicConfig.retry' })}
            </Button>
          )}
        />
      )}

      <Card loading={loading}>
        <Form form={form} layout="vertical" initialValues={{
          enabled: false,
          messageTemplates: emptyArrayText,
          knowledgeBase: emptyArrayText,
          tasks: emptyArrayText,
          flows: emptyArrayText,
          plugins: emptyArrayText,
        }}>
          <Row gutter={16}>
            <Col xs={24} md={10}>
              <Form.Item label="Tenant">
                <Select
                  value={selectedTenantId ?? undefined}
                  options={tenantOptions}
                  onChange={setSelectedTenantId}
                  placeholder="Select tenant"
                  showSearch
                  optionFilterProp="label"
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={4}>
              <Form.Item label="Enabled" name="enabled" valuePropName="checked">
                <Switch />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item
                label="Allowed Contacts"
                name="allowedContactIds"
                tooltip="One per line or comma separated. Empty means all tenant users."
              >
                <TextArea rows={4} placeholder="6590000000@c.us&#10;6590000001" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label="Allowed IPs"
                name="allowedIps"
                tooltip="Exact IP or CIDR. Empty means all IPs."
              >
                <TextArea rows={4} placeholder="203.0.113.10&#10;10.0.0.0/24" />
              </Form.Item>
            </Col>
          </Row>

          <Tabs
            items={jsonFields.map(field => ({
              key: field.key,
              label: field.label,
              children: (
                <Space direction="vertical" style={{ width: '100%' }}>
                  <Button size="small" onClick={() => formatField(field.key)}>
                    Format JSON
                  </Button>
                  <Form.Item
                    name={field.key}
                    style={{ marginBottom: 0 }}
                    rules={[{
                      validator: async (_, value) => {
                        parseJSONArray(field.label, value || emptyArrayText);
                      }
                    }]}
                  >
                    <TextArea
                      rows={18}
                      placeholder={field.placeholder}
                      style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace' }}
                    />
                  </Form.Item>
                  {(field.key === 'flows' || field.key === 'plugins') && selectedTenantId !== null && (
                    <TeamActions tenantId={selectedTenantId} />
                  )}
                </Space>
              ),
            }))}
          />
        </Form>
      </Card>
    </Space>
  );
};

export default TenantPublicConfigManagement;
