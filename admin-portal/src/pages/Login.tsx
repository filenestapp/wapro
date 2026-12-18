import React, { useState } from 'react';
import { Form, Input, Button, Typography, Alert, Space } from 'antd';
import { UserOutlined, LockOutlined, ApartmentOutlined } from '@ant-design/icons';
import { FormattedMessage, useIntl } from 'react-intl';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import PasswordInput from '../components/auth/PasswordInput';
import { useAuth } from '../contexts/AuthContext';
import { useLocale } from '../contexts/LocaleContext';
import GoogleSignIn from '../components/auth/GoogleSignIn';
import AuthLocaleSwitch from '../components/auth/AuthLocaleSwitch';
import { useAuthPage } from '../components/auth/useAuthPage';
import { authErrorMessage } from '../utils/authErrors';
import { isPaidPlanCode, parseBillingInterval } from '../config/billingPlans';
import type { BillingInterval, PaidPlanCode } from '../services/api';

const { Title, Text } = Typography;

interface LoginFormValues {
  username: string;
  password: string;
  tenantCode?: string;
}

// Router state the reset and register flows pass to the login page. It is not in the URL, so a
// bookmark or shared link cannot show a success notice.
export interface LoginNotice {
  notice: 'reset' | 'created';
  email?: string;
  plan?: { code: PaidPlanCode; interval: BillingInterval };
}

const readNotice = (state: unknown): LoginNotice | null => {
  const value = state as Partial<LoginNotice> | null;
  if (!value || (value.notice !== 'reset' && value.notice !== 'created')) return null;
  return {
    notice: value.notice,
    email: typeof value.email === 'string' ? value.email : undefined,
    plan: value.plan && isPaidPlanCode(value.plan.code)
      ? { code: value.plan.code, interval: parseBillingInterval(value.plan.interval) }
      : undefined,
  };
};

const LoginPage: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const intl = useIntl();
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();
  const { locale } = useLocale();
  const isMounted = useAuthPage(() => setError(null));
  // Read once, then dropped from history so a reload or back navigation does not show it again.
  const [notice] = useState(() => readNotice(location.state));
  React.useEffect(() => {
    if (location.state) navigate(location.pathname, { replace: true, state: null });
  }, []);

  const goToApp = () => {
    if (notice?.plan) {
      navigate(`/billing?plan=${notice.plan.code}&interval=${notice.plan.interval}`, { replace: true });
    } else {
      navigate('/dashboard');
    }
  };

  const handleSubmit = async (values: LoginFormValues) => {
    setLoading(true);
    setError(null);

    try {
      // false: a newer sign-in (or leaving the page) superseded this one.
      if ((await login(values.username.trim(), values.password, values.tenantCode?.trim() || undefined)) && isMounted()) {
        goToApp();
      }
    } catch (err) {
      if (!isMounted()) return;
      setError(authErrorMessage(intl, err, intl.formatMessage({ id: 'login.failed', defaultMessage: 'Login failed' }), 'login'));
    } finally {
      if (isMounted()) setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-page__panel">
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          <AuthLocaleSwitch />
          <div className="auth-page__heading">
            <span className="auth-page__brand-mark">WA</span>
            <Title level={2} style={{ marginBottom: 6 }}>
              <FormattedMessage id="login.title" defaultMessage="Admin Login" />
            </Title>
            <Text type="secondary">
              <FormattedMessage id="login.tenantCode.hint" defaultMessage="Signing in with your email? Leave the tenant code blank." />
            </Text>
          </div>

          {notice?.notice === 'created' && !error && (
            <Alert
              type="info"
              showIcon
              message={intl.formatMessage({ id: 'auth.error.SIGN_IN_REQUIRED', defaultMessage: 'Your workspace was created. Sign in to continue.' })}
            />
          )}

          {notice?.notice === 'reset' && !error && (
            <Alert
              type="success"
              showIcon
              message={intl.formatMessage({ id: 'login.resetDone', defaultMessage: 'Your password was reset. Sign in with the new password.' })}
            />
          )}

          {error && (
            <Alert
              message={error}
              type="error"
              showIcon
              closable={{ 'aria-label': intl.formatMessage({ id: 'auth.close', defaultMessage: 'Close' }) }}
              onClose={() => setError(null)}
            />
          )}

          <GoogleSignIn locale={locale} onSignedIn={goToApp} onError={setError} />

          <Form
            name="login"
            onFinish={handleSubmit}
            autoComplete="on"
            layout="vertical"
            initialValues={{
              // After a reset or a new workspace, sign in by email: a remembered tenant code may
              // belong to another workspace.
              tenantCode: notice ? '' : localStorage.getItem('admin_last_tenant_code') || '',
              username: notice?.email ?? '',
            }}
            onValuesChange={(changedValues) => {
              if ('tenantCode' in changedValues) {
                localStorage.setItem('admin_last_tenant_code', changedValues.tenantCode || '');
              }
            }}
          >
            <Form.Item
              name="tenantCode"
              label={intl.formatMessage({ id: 'login.tenantCode', defaultMessage: 'Tenant Code' })}
            >
              <Input
                prefix={<ApartmentOutlined />}
                placeholder={intl.formatMessage({ id: 'login.tenantCode.placeholder', defaultMessage: 'e.g. acme-sg' })}
                size="large"
                autoComplete="off"
              />
            </Form.Item>

            <Form.Item
              name="username"
              label={intl.formatMessage({ id: 'login.username', defaultMessage: 'Email or username' })}
              rules={[
                { required: true, message: intl.formatMessage({ id: 'login.username.required', defaultMessage: 'Please enter your email or username' }) }
              ]}
            >
              <Input
                prefix={<UserOutlined />}
                placeholder={intl.formatMessage({ id: 'login.username.placeholder', defaultMessage: 'you@company.com' })}
                size="large"
                autoComplete="username"
              />
            </Form.Item>

            <Form.Item
              name="password"
              label={intl.formatMessage({ id: 'login.password', defaultMessage: 'Password' })}
              rules={[
                { required: true, message: intl.formatMessage({ id: 'login.password.required', defaultMessage: 'Please enter password' }) }
              ]}
            >
              <PasswordInput
                prefix={<LockOutlined />}
                placeholder={intl.formatMessage({ id: 'login.password.placeholder', defaultMessage: 'Enter password' })}
                size="large"
                autoComplete="current-password"
              />
            </Form.Item>

            <div style={{ textAlign: 'right', marginTop: -12, marginBottom: 16 }}>
              <Link to="/forgot-password">
                <FormattedMessage id="login.forgotPassword" defaultMessage="Forgot password?" />
              </Link>
            </div>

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
            <FormattedMessage id="login.newToWapro" defaultMessage="New to WAPro?" />{' '}
            <Link to="/register"><FormattedMessage id="login.createWorkspace" defaultMessage="Create workspace" /></Link>
          </Text>
        </Space>
      </div>
    </div>
  );
};

export default LoginPage;
