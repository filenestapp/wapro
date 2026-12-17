import React, { useState } from 'react';
import { Alert, Button, Form, Input, Space, Tag, Typography } from 'antd';
import { ApartmentOutlined, LockOutlined, MailOutlined, UserOutlined } from '@ant-design/icons';
import { useIntl } from 'react-intl';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import PasswordInput from '../components/auth/PasswordInput';
import { useAuth } from '../contexts/AuthContext';
import { useLocale } from '../contexts/LocaleContext';
import { findPlan, isPaidPlanCode, parseBillingInterval } from '../config/billingPlans';
import GoogleSignIn from '../components/auth/GoogleSignIn';
import CodeField, { CODE_FIELD_ERRORS } from '../components/auth/CodeField';
import { useAuthPage } from '../components/auth/useAuthPage';
import AuthLocaleSwitch from '../components/auth/AuthLocaleSwitch';
import { newPasswordRules } from '../components/auth/codeRules';
import { trimEmail } from '../utils/email';
import type { LoginNotice } from './Login';
import { authErrorCode, authErrorMessage } from '../utils/authErrors';

const { Title, Text } = Typography;

interface RegisterFormValues {
  workspaceName: string;
  displayName: string;
  email: string;
  code: string;
  password: string;
  confirmPassword: string;
}

const RegisterPage: React.FC = () => {
  const intl = useIntl();
  const [form] = Form.useForm<RegisterFormValues>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { registerWorkspace } = useAuth();
  const { locale } = useLocale();
  const email = Form.useWatch('email', form);
  const isMounted = useAuthPage(() => setError(null));

  const requestedPlan = searchParams.get('plan');
  const selectedPlan = isPaidPlanCode(requestedPlan) ? findPlan(requestedPlan) : undefined;
  const interval = parseBillingInterval(searchParams.get('interval'));

  const goToApp = () => {
    if (selectedPlan) {
      navigate(`/billing?plan=${selectedPlan.code}&interval=${interval}`, { replace: true });
    } else {
      navigate('/dashboard', { replace: true });
    }
  };

  const getEmail = async () => {
    try {
      const { email } = await form.validateFields(['email']);
      return email.trim();
    } catch {
      return undefined;
    }
  };

  const handleSubmit = async (values: RegisterFormValues) => {
    setLoading(true);
    setError(null);
    try {
      const signedIn = await registerWorkspace({
        email: values.email.trim(),
        password: values.password,
        displayName: values.displayName.trim(),
        workspaceName: values.workspaceName.trim(),
        locale: locale.startsWith('zh') ? 'zh' : 'en',
        code: values.code.trim(),
      });
      // false: the user started another sign-in meanwhile, which owns the session and navigation.
      if (signedIn && isMounted()) goToApp();
    } catch (err) {
      if (!isMounted()) return;
      if (authErrorCode(err) === 'SIGN_IN_REQUIRED') {
        // The workspace exists: sign in by email (no stale tenant code), then continue to the plan.
        const notice: LoginNotice = {
          notice: 'created',
          email: values.email.trim(),
          plan: selectedPlan && isPaidPlanCode(requestedPlan) ? { code: requestedPlan, interval } : undefined,
        };
        navigate('/login', { replace: true, state: notice });
        return;
      }
      const message = authErrorMessage(intl, err, intl.formatMessage({ id: 'register.failed', defaultMessage: 'Could not create your workspace. Please try again.' }));
      if (CODE_FIELD_ERRORS.has(String(authErrorCode(err)))) {
        form.setFields([{ name: 'code', errors: [message] }]);
      } else {
        setError(message);
      }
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
              {intl.formatMessage({ id: 'register.title', defaultMessage: 'Create your WAPro workspace' })}
            </Title>
            <Text type="secondary">
              {intl.formatMessage({ id: 'register.subtitle', defaultMessage: 'Includes a 14-day Pro trial on new workspaces. Switch or upgrade anytime.' })}
            </Text>
            {selectedPlan && (
              <Tag color="purple" style={{ marginInlineEnd: 0 }}>
                {intl.formatMessage(
                  { id: 'register.selectedPlan', defaultMessage: 'Selected plan: {plan} ({interval})' },
                  {
                    plan: intl.formatMessage({ id: `plan.name.${selectedPlan.code}`, defaultMessage: selectedPlan.name }),
                    interval: interval === 'year'
                      ? intl.formatMessage({ id: 'register.interval.year', defaultMessage: 'yearly' })
                      : intl.formatMessage({ id: 'register.interval.month', defaultMessage: 'monthly' }),
                  },
                )}
              </Tag>
            )}
          </div>

          {error && (
            <Alert message={error} type="error" showIcon closable={{ 'aria-label': intl.formatMessage({ id: 'auth.close', defaultMessage: 'Close' }) }} onClose={() => setError(null)} />
          )}

          <GoogleSignIn
            locale={locale}
            getWorkspaceName={() => form.getFieldValue('workspaceName')}
            onSignedIn={goToApp}
            onError={setError}
          />

          <Form<RegisterFormValues> form={form} name="register" layout="vertical" onFinish={handleSubmit} requiredMark={false}>
            <Form.Item
              name="workspaceName"
              label={intl.formatMessage({ id: 'register.workspaceName', defaultMessage: 'Workspace name' })}
              rules={[
                { required: true, whitespace: true, message: intl.formatMessage({ id: 'register.workspaceName.required', defaultMessage: 'Please enter a workspace name' }) },
                { max: 255, message: intl.formatMessage({ id: 'auth.error.NAME_TOO_LONG', defaultMessage: 'The name is too long (255 characters at most).' }) },
              ]}
            >
              <Input prefix={<ApartmentOutlined />} placeholder={intl.formatMessage({ id: 'register.workspaceName.placeholder', defaultMessage: 'e.g. Acme Sales' })} size="large" autoComplete="organization" />
            </Form.Item>

            <Form.Item
              name="displayName"
              label={intl.formatMessage({ id: 'register.displayName', defaultMessage: 'Your name' })}
              rules={[
                { required: true, whitespace: true, message: intl.formatMessage({ id: 'register.displayName.required', defaultMessage: 'Please enter your name' }) },
                { max: 255, message: intl.formatMessage({ id: 'auth.error.NAME_TOO_LONG', defaultMessage: 'The name is too long (255 characters at most).' }) },
              ]}
            >
              <Input prefix={<UserOutlined />} placeholder={intl.formatMessage({ id: 'register.displayName.placeholder', defaultMessage: 'Your full name' })} size="large" autoComplete="name" />
            </Form.Item>

            <Form.Item
              name="email"
              label={intl.formatMessage({ id: 'register.email', defaultMessage: 'Work email' })}
              normalize={trimEmail}
              rules={[
                { required: true, message: intl.formatMessage({ id: 'auth.email.required', defaultMessage: 'Please enter your email' }) },
                { type: 'email', message: intl.formatMessage({ id: 'auth.email.invalid', defaultMessage: 'Please enter a valid email address' }) },
                { max: 191, message: intl.formatMessage({ id: 'auth.error.EMAIL_TOO_LONG', defaultMessage: 'The email address is too long.' }) },
              ]}
            >
              <Input prefix={<MailOutlined />} placeholder="you@company.com" size="large" autoComplete="email" />
            </Form.Item>

            <CodeField purpose="register" locale={locale} email={email} validateEmail={getEmail} onError={setError} />

            <Form.Item
              name="password"
              label={intl.formatMessage({ id: 'auth.password', defaultMessage: 'Password' })}
              rules={newPasswordRules(intl)}
              hasFeedback
            >
              <PasswordInput prefix={<LockOutlined />} placeholder={intl.formatMessage({ id: 'auth.password.placeholder', defaultMessage: 'At least 8 characters' })} size="large" autoComplete="new-password" />
            </Form.Item>

            <Form.Item
              name="confirmPassword"
              label={intl.formatMessage({ id: 'auth.password.confirm', defaultMessage: 'Confirm password' })}
              dependencies={['password']}
              hasFeedback
              rules={[
                { required: true, message: intl.formatMessage({ id: 'auth.password.confirmRequired', defaultMessage: 'Please confirm your password' }) },
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    if (!value || getFieldValue('password') === value) return Promise.resolve();
                    return Promise.reject(new Error(intl.formatMessage({ id: 'auth.password.mismatch', defaultMessage: 'Passwords do not match' })));
                  },
                }),
              ]}
            >
              <PasswordInput prefix={<LockOutlined />} placeholder={intl.formatMessage({ id: 'auth.password.repeat', defaultMessage: 'Repeat your password' })} size="large" autoComplete="new-password" />
            </Form.Item>

            <Form.Item style={{ marginBottom: 8 }}>
              <Button type="primary" htmlType="submit" loading={loading} size="large" style={{ width: '100%', height: 48 }}>
                {intl.formatMessage({ id: 'register.submit', defaultMessage: 'Create workspace' })}
              </Button>
            </Form.Item>
          </Form>

          <Text type="secondary" style={{ textAlign: 'center', display: 'block' }}>
            {intl.formatMessage({ id: 'register.haveWorkspace', defaultMessage: 'Already have a workspace?' })}{' '}
            <Link to="/login">{intl.formatMessage({ id: 'register.signIn', defaultMessage: 'Sign in' })}</Link>
          </Text>
        </Space>
      </div>
    </div>
  );
};

export default RegisterPage;
