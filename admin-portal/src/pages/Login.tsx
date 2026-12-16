import React, { useState } from 'react';
import { Form, Input, Button, Typography, Alert, Space } from 'antd';
import { UserOutlined, LockOutlined, ApartmentOutlined } from '@ant-design/icons';
import { FormattedMessage, useIntl } from 'react-intl';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

const { Title, Text } = Typography;

interface LoginFormValues {
  username: string;
  password: string;
  tenantCode?: string;
}

const LoginPage: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const intl = useIntl();
  const navigate = useNavigate();
  const { login } = useAuth();

  const handleSubmit = async (values: LoginFormValues) => {
    console.log('🔐 Login attempt:', values.username);
    setLoading(true);
    setError(null);

    try {
      await login(values.username, values.password, values.tenantCode?.trim() || undefined);
      console.log('✅ Login successful, redirecting to dashboard');
      // Navigate to dashboard after successful login
      navigate('/dashboard');
    } catch (err: any) {
      console.error('❌ Login failed:', err);
      setError(err.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-page__panel">
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          <div className="auth-page__heading">
            <span className="auth-page__brand-mark">WA</span>
            <Title level={2} style={{ marginBottom: 6 }}>
              <FormattedMessage id="login.title" defaultMessage="Admin Login" />
            </Title>
            <Text type="secondary">Tenant code is optional for super admin.</Text>
          </div>

          {error && (
            <Alert
              message={error}
              type="error"
              showIcon
              closable
              onClose={() => setError(null)}
            />
          )}

          <Form
            name="login"
            onFinish={handleSubmit}
            autoComplete="off"
            layout="vertical"
            initialValues={{
              tenantCode: localStorage.getItem('admin_last_tenant_code') || '',
            }}
            onValuesChange={(changedValues) => {
              if ('tenantCode' in changedValues) {
                localStorage.setItem('admin_last_tenant_code', changedValues.tenantCode || '');
              }
            }}
          >
            <Form.Item
              name="tenantCode"
              label="Tenant Code"
            >
              <Input
                prefix={<ApartmentOutlined />}
                placeholder="例如：acme-sg"
                size="large"
              />
            </Form.Item>

            <Form.Item
              name="username"
              label={intl.formatMessage({ id: 'login.username', defaultMessage: 'Username' })}
              rules={[
                { required: true, message: intl.formatMessage({ id: 'login.username.required', defaultMessage: 'Please enter username' }) }
              ]}
            >
              <Input
                prefix={<UserOutlined />}
                placeholder={intl.formatMessage({ id: 'login.username.placeholder', defaultMessage: 'Enter username' })}
                size="large"
              />
            </Form.Item>

            <Form.Item
              name="password"
              label={intl.formatMessage({ id: 'login.password', defaultMessage: 'Password' })}
              rules={[
                { required: true, message: intl.formatMessage({ id: 'login.password.required', defaultMessage: 'Please enter password' }) }
              ]}
            >
              <Input.Password
                prefix={<LockOutlined />}
                placeholder={intl.formatMessage({ id: 'login.password.placeholder', defaultMessage: 'Enter password' })}
                size="large"
              />
            </Form.Item>

            <Form.Item style={{ marginBottom: 8 }}>
              <Button
                type="primary"
                htmlType="submit"
                loading={loading}
                size="large"
                style={{ width: '100%', height: 48 }}
              >
                <FormattedMessage id="login.submit" defaultMessage="Login" />
              </Button>
            </Form.Item>
          </Form>

          <Text type="secondary" style={{ textAlign: 'center', display: 'block' }}>
            New to WAPro? <Link to="/register">Create workspace</Link>
          </Text>
        </Space>
      </div>
    </div>
  );
};

export default LoginPage;
