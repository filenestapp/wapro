import React, { useState, useEffect } from 'react';
import {
  Card,
  Form,
  Input,
  Button,
  Switch,
  Select,
  InputNumber,
  Divider,
  message,
  Space,
  Table,
  Modal,
  Tag,
  Popconfirm,
  Tooltip,
} from 'antd';
import { SaveOutlined, ReloadOutlined, SettingOutlined, EditOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useIntl } from 'react-intl';
import apiService from '../services/api';

const { Option } = Select;
const { TextArea } = Input;

interface Setting {
  key: string;
  value: any;
  type: 'string' | 'number' | 'boolean' | 'json';
  description?: string;
  createdAt: string;
  updatedAt: string;
}

const SettingsManagement: React.FC = () => {
  const intl = useIntl();
  const [generalForm] = Form.useForm();
  const [settingForm] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [settings, setSettings] = useState<Setting[]>([]);
  const [addModalVisible, setAddModalVisible] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [selectedSetting, setSelectedSetting] = useState<Setting | null>(null);

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    console.log('⚙️ Loading settings...');
    setLoading(true);
    try {
      // 临时模拟数据
      const mockSettings: Setting[] = [
        {
          key: 'app.name',
          value: 'WA Plus Admin',
          type: 'string',
          description: 'Application name',
          createdAt: '2024-01-01T00:00:00Z',
          updatedAt: '2024-01-01T00:00:00Z',
        },
        {
          key: 'app.debug',
          value: true,
          type: 'boolean',
          description: 'Enable debug mode',
          createdAt: '2024-01-01T00:00:00Z',
          updatedAt: '2024-01-15T10:30:00Z',
        },
        {
          key: 'app.max_users',
          value: 1000,
          type: 'number',
          description: 'Maximum number of users',
          createdAt: '2024-01-01T00:00:00Z',
          updatedAt: '2024-01-01T00:00:00Z',
        },
        {
          key: 'features.enabled',
          value: { messaging: true, analytics: true, campaigns: false },
          type: 'json',
          description: 'Enabled features configuration',
          createdAt: '2024-01-01T00:00:00Z',
          updatedAt: '2024-01-10T00:00:00Z',
        },
      ];
      setSettings(mockSettings);

      // 设置表单的初始值
      const formValues: any = {};
      mockSettings.forEach(setting => {
        formValues[setting.key] = setting.value;
      });
      generalForm.setFieldsValue(formValues);
    } catch (error: any) {
      console.error('❌ Failed to load settings:', error);
      message.error(error.message || 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveGeneralSettings = async (values: any) => {
    console.log('⚙️ Saving general settings:', values);
    setLoading(true);
    try {
      // 这里应该调用API保存设置
      // await apiService.updateSystemSettings(values);
      message.success('Settings saved successfully');
    } catch (error: any) {
      console.error('❌ Failed to save settings:', error);
      message.error(error.message || 'Failed to save settings');
    } finally {
      setLoading(false);
    }
  };

  const handleAddSetting = async (values: any) => {
    console.log('⚙️ Adding setting:', values);
    try {
      let processedValue = values.value;
      if (values.type === 'number') {
        processedValue = parseFloat(values.value);
      } else if (values.type === 'boolean') {
        processedValue = values.value === 'true';
      } else if (values.type === 'json') {
        try {
          processedValue = JSON.parse(values.value);
        } catch (e) {
          message.error('Invalid JSON format');
          return;
        }
      }

      await apiService.setSetting(values.key, processedValue);
      message.success('Setting added successfully');
      setAddModalVisible(false);
      settingForm.resetFields();
      loadSettings();
    } catch (error: any) {
      console.error('❌ Failed to add setting:', error);
      message.error(error.message || 'Failed to add setting');
    }
  };

  const handleUpdateSetting = async (values: any) => {
    if (!selectedSetting) return;

    console.log('⚙️ Updating setting:', selectedSetting.key, values);
    try {
      let processedValue = values.value;
      if (values.type === 'number') {
        processedValue = parseFloat(values.value);
      } else if (values.type === 'boolean') {
        processedValue = values.value === 'true';
      } else if (values.type === 'json') {
        try {
          processedValue = JSON.parse(values.value);
        } catch (e) {
          message.error('Invalid JSON format');
          return;
        }
      }

      await apiService.setSetting(selectedSetting.key, processedValue);
      message.success('Setting updated successfully');
      setEditModalVisible(false);
      setSelectedSetting(null);
      settingForm.resetFields();
      loadSettings();
    } catch (error: any) {
      console.error('❌ Failed to update setting:', error);
      message.error(error.message || 'Failed to update setting');
    }
  };

  const handleDeleteSetting = async (key: string) => {
    console.log('⚙️ Deleting setting:', key);
    try {
      await apiService.deleteSetting(key);
      message.success('Setting deleted successfully');
      loadSettings();
    } catch (error: any) {
      console.error('❌ Failed to delete setting:', error);
      message.error(error.message || 'Failed to delete setting');
    }
  };

  const openEditModal = (setting: Setting) => {
    setSelectedSetting(setting);
    const displayValue = setting.type === 'json' ? JSON.stringify(setting.value, null, 2) : setting.value.toString();
    settingForm.setFieldsValue({
      key: setting.key,
      value: displayValue,
      type: setting.type,
      description: setting.description,
    });
    setEditModalVisible(true);
  };

  const renderValue = (value: any, type: string) => {
    if (type === 'boolean') {
      return <Tag color={value ? 'green' : 'red'}>{value ? 'True' : 'False'}</Tag>;
    } else if (type === 'json') {
      return <code style={{ fontSize: '12px' }}>{JSON.stringify(value)}</code>;
    } else {
      return <span>{value}</span>;
    }
  };

  const columns = [
    {
      title: 'Key',
      dataIndex: 'key',
      key: 'key',
      width: '25%',
    },
    {
      title: 'Value',
      dataIndex: 'value',
      key: 'value',
      width: '30%',
      render: (value: any, record: Setting) => renderValue(value, record.type),
    },
    {
      title: 'Type',
      dataIndex: 'type',
      key: 'type',
      width: '10%',
      render: (type: string) => (
        <Tag color="blue">{type}</Tag>
      ),
    },
    {
      title: 'Description',
      dataIndex: 'description',
      key: 'description',
      width: '25%',
    },
    {
      title: 'Actions',
      key: 'actions',
      width: '10%',
      render: (record: Setting) => (
        <Space>
          <Tooltip title="Edit Setting">
            <Button
              type="text"
              icon={<EditOutlined />}
              onClick={() => openEditModal(record)}
            />
          </Tooltip>
          <Popconfirm
            title="Are you sure you want to delete this setting?"
            onConfirm={() => handleDeleteSetting(record.key)}
            okText="Yes"
            cancelText="No"
          >
            <Tooltip title="Delete Setting">
              <Button
                type="text"
                icon={<DeleteOutlined />}
                danger
              />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div className="portal-responsive-page" style={{ padding: '0' }}>
      {/* General Settings */}
      <Card
        title={
          <Space>
            <SettingOutlined />
            <span>General Settings</span>
          </Space>
        }
        style={{ marginBottom: '24px' }}
      >
        <Form
          form={generalForm}
          layout="vertical"
          onFinish={handleSaveGeneralSettings}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '24px' }}>
            <Form.Item
              name="app.name"
              label="Application Name"
            >
              <Input placeholder="Enter application name" />
            </Form.Item>

            <Form.Item
              name="app.debug"
              label="Debug Mode"
              valuePropName="checked"
            >
              <Switch />
            </Form.Item>

            <Form.Item
              name="app.max_users"
              label="Maximum Users"
            >
              <InputNumber min={1} max={10000} style={{ width: '100%' }} />
            </Form.Item>
          </div>

          <Divider />

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
            <Button
              icon={<ReloadOutlined />}
              onClick={loadSettings}
              loading={loading}
            >
              Reset
            </Button>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              htmlType="submit"
              loading={loading}
            >
              Save Settings
            </Button>
          </div>
        </Form>
      </Card>

      {/* Advanced Settings */}
      <Card
        title="Advanced Settings"
        extra={
          <Space>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => setAddModalVisible(true)}
            >
              Add Setting
            </Button>
            <Button
              icon={<ReloadOutlined />}
              onClick={loadSettings}
              loading={loading}
            >
              Refresh
            </Button>
          </Space>
        }
      >
        <Table
          columns={columns}
          dataSource={settings}
          rowKey="key"
          loading={loading}
          pagination={{
            showSizeChanger: true,
            showQuickJumper: true,
            showTotal: (total) => `Total ${total} settings`,
          }}
        />
      </Card>

      {/* Add Setting Modal */}
      <Modal
        title="Add Setting"
        open={addModalVisible}
        onCancel={() => {
          setAddModalVisible(false);
          settingForm.resetFields();
        }}
        onOk={() => settingForm.submit()}
        width={600}
      >
        <Form
          form={settingForm}
          layout="vertical"
          onFinish={handleAddSetting}
        >
          <Form.Item
            name="key"
            label="Key"
            rules={[{ required: true, message: 'Please enter setting key' }]}
          >
            <Input placeholder="Enter setting key (e.g., app.feature)" />
          </Form.Item>
          <Form.Item
            name="type"
            label="Type"
            rules={[{ required: true, message: 'Please select type' }]}
          >
            <Select placeholder="Select value type">
              <Option value="string">String</Option>
              <Option value="number">Number</Option>
              <Option value="boolean">Boolean</Option>
              <Option value="json">JSON</Option>
            </Select>
          </Form.Item>
          <Form.Item
            name="value"
            label="Value"
            rules={[{ required: true, message: 'Please enter value' }]}
          >
            <TextArea
              rows={4}
              placeholder="Enter value (for JSON, use valid JSON format)"
            />
          </Form.Item>
          <Form.Item
            name="description"
            label="Description"
          >
            <Input placeholder="Enter description (optional)" />
          </Form.Item>
        </Form>
      </Modal>

      {/* Edit Setting Modal */}
      <Modal
        title="Edit Setting"
        open={editModalVisible}
        onCancel={() => {
          setEditModalVisible(false);
          setSelectedSetting(null);
          settingForm.resetFields();
        }}
        onOk={() => settingForm.submit()}
        width={600}
      >
        <Form
          form={settingForm}
          layout="vertical"
          onFinish={handleUpdateSetting}
        >
          <Form.Item
            name="key"
            label="Key"
          >
            <Input disabled />
          </Form.Item>
          <Form.Item
            name="type"
            label="Type"
            rules={[{ required: true, message: 'Please select type' }]}
          >
            <Select placeholder="Select value type">
              <Option value="string">String</Option>
              <Option value="number">Number</Option>
              <Option value="boolean">Boolean</Option>
              <Option value="json">JSON</Option>
            </Select>
          </Form.Item>
          <Form.Item
            name="value"
            label="Value"
            rules={[{ required: true, message: 'Please enter value' }]}
          >
            <TextArea
              rows={4}
              placeholder="Enter value (for JSON, use valid JSON format)"
            />
          </Form.Item>
          <Form.Item
            name="description"
            label="Description"
          >
            <Input placeholder="Enter description (optional)" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

export default SettingsManagement;
