import React, { useState } from 'react';
import { Alert, Button, Form, Input } from 'antd';
import { LockOutlined, MailOutlined } from '@ant-design/icons';
import { useIntl } from 'react-intl';
import { Link, useNavigate } from 'react-router-dom';
import PasswordInput from '../components/auth/PasswordInput';
import apiService from '../services/api';
import { useLocale } from '../contexts/LocaleContext';
import CodeField, { CODE_FIELD_ERRORS } from '../components/auth/CodeField';
import { useAuthPage } from '../components/auth/useAuthPage';
import AuthPage from '../components/auth/AuthPage';
import { newPasswordRules } from '../components/auth/codeRules';
import { trimEmail } from '../utils/email';
import type { LoginNotice } from './Login';
import { authErrorCode, authErrorMessage } from '../utils/authErrors';

interface ResetFormValues {
  email: string;
  code: string;
  newPassword: string;
  confirmPassword: string;
}

// Forgot password: email a `reset_password` code, then set a new password (contract §4.1 items 6-7).
const ForgotPasswordPage: React.FC = () => {
  const intl = useIntl();
  const navigate = useNavigate();
  const { locale } = useLocale();
  const [form] = Form.useForm<ResetFormValues>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const email = Form.useWatch('email', form);
  const isMounted = useAuthPage(() => setError(null));

  const getEmail = async () => {
    try {
      const { email } = await form.validateFields(['email']);
      return email.trim();
    } catch {
      return undefined;
    }
  };

  const handleSubmit = async (values: ResetFormValues) => {
    setLoading(true);
    setError(null);
    try {
      await apiService.resetPassword({ email: values.email.trim(), code: values.code.trim(), newPassword: values.newPassword });
      if (!isMounted()) return;
      const notice: LoginNotice = { notice: 'reset', email: values.email.trim() };
      navigate('/login', { replace: true, state: notice });
    } catch (err) {
      if (!isMounted()) return;
      const message = authErrorMessage(intl, err, intl.formatMessage({ id: 'reset.failed', defaultMessage: 'Could not reset your password. Please try again.' }));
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
    <AuthPage
      title={intl.formatMessage({ id: 'reset.title' })}
      subtitle={intl.formatMessage({ id: 'reset.subtitle' })}
      footer={(
        <>
          <Link to="/login">{intl.formatMessage({ id: 'reset.backToLogin', defaultMessage: 'Back to sign in' })}</Link>
        </>
      )}
    >
      {error && <Alert message={error} type="error" showIcon closable={{ 'aria-label': intl.formatMessage({ id: 'auth.close', defaultMessage: 'Close' }) }} onClose={() => setError(null)} />}

      <Form<ResetFormValues> form={form} name="reset" layout="vertical" onFinish={handleSubmit} requiredMark={false}>
        <Form.Item
          name="email"
          label={intl.formatMessage({ id: 'auth.email', defaultMessage: 'Email' })}
          normalize={trimEmail}
          rules={[
            { required: true, message: intl.formatMessage({ id: 'auth.email.required', defaultMessage: 'Please enter your email' }) },
            { type: 'email', message: intl.formatMessage({ id: 'auth.email.invalid', defaultMessage: 'Please enter a valid email address' }) },
          ]}
        >
          <Input prefix={<MailOutlined />} placeholder="you@company.com" size="large" autoComplete="email" />
        </Form.Item>

        <CodeField purpose="reset_password" locale={locale} email={email} validateEmail={getEmail} onError={setError} />

        <Form.Item
          name="newPassword"
          label={intl.formatMessage({ id: 'reset.newPassword', defaultMessage: 'New password' })}
          rules={newPasswordRules(intl)}
          hasFeedback
        >
          <PasswordInput prefix={<LockOutlined />} size="large" autoComplete="new-password" />
        </Form.Item>

        <Form.Item
          name="confirmPassword"
          label={intl.formatMessage({ id: 'auth.password.confirm', defaultMessage: 'Confirm password' })}
          dependencies={['newPassword']}
          hasFeedback
          rules={[
            { required: true, message: intl.formatMessage({ id: 'auth.password.confirmRequired', defaultMessage: 'Please confirm your password' }) },
            ({ getFieldValue }) => ({
              validator(_, value) {
                if (!value || getFieldValue('newPassword') === value) return Promise.resolve();
                return Promise.reject(new Error(intl.formatMessage({ id: 'auth.password.mismatch', defaultMessage: 'Passwords do not match' })));
              },
            }),
          ]}
        >
          <PasswordInput prefix={<LockOutlined />} size="large" autoComplete="new-password" />
        </Form.Item>

        <Form.Item>
          <Button type="primary" htmlType="submit" loading={loading} size="large" block>
            {intl.formatMessage({ id: 'reset.submit', defaultMessage: 'Reset password' })}
          </Button>
        </Form.Item>
      </Form>
    </AuthPage>
  );
};

export default ForgotPasswordPage;
