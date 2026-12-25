import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Form, Input } from 'antd';
import { LockOutlined, MailOutlined } from '@ant-design/icons';
import { useIntl } from 'react-intl';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import PasswordInput from '../components/auth/PasswordInput';
import { useAuth } from '../contexts/AuthContext';
import { useLocale } from '../contexts/LocaleContext';
import { parseBillingInterval } from '../config/billingPlans';
import GoogleSignIn from '../components/auth/GoogleSignIn';
import CodeField, { CODE_FIELD_ERRORS } from '../components/auth/CodeField';
import PlanChoice, { type SignUpPlan } from '../components/auth/PlanChoice';
import { requestSignUpCode } from '../components/auth/SendCodeButton';
import { useAuthPage } from '../components/auth/useAuthPage';
import AuthPage from '../components/auth/AuthPage';
import { newPasswordRules } from '../components/auth/codeRules';
import { trimEmail } from '../utils/email';
import type { LoginNotice } from './Login';
import { authErrorCode, authErrorMessage } from '../utils/authErrors';

interface RegisterFormValues {
  email: string;
  password: string;
  code: string;
}

/**
 * Sign-up in two steps (contract §4.1 items 2 and 6): email and password, then the emailed code.
 * The account is created with the code. The password stays in this form until then.
 */
const RegisterPage: React.FC = () => {
  const intl = useIntl();
  const [form] = Form.useForm<RegisterFormValues>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The address of the second step, or null in the first one.
  const [verifying, setVerifying] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { registerWorkspace } = useAuth();
  const { locale } = useLocale();
  const isMounted = useAuthPage(() => setError(null));
  // The website's plan buttons link here with the plan.
  const [plan, setPlan] = useState<SignUpPlan>(() => ({
    code: searchParams.get('plan') === 'business' ? 'business' : 'pro',
    interval: parseBillingInterval(searchParams.get('interval')),
  }));
  const apiLocale = locale.startsWith('zh') ? 'zh' : 'en';

  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    document.getElementById(verifying ? 'register_code' : 'register_email')?.focus();
  }, [verifying]);

  // The sixth digit submits. Not in onValuesChange: the field's own validation, which follows it,
  // would cancel the one of the submission.
  const code = Form.useWatch('code', form);
  useEffect(() => {
    if (code?.length === 6) form.submit();
  }, [code]);

  const goToApp = () => {
    if (plan.code === 'business') {
      // The billing page opens the payment. Without it the account keeps the Pro trial.
      navigate(`/billing?plan=business&interval=${plan.interval}`, { replace: true, state: { startCheckout: true } });
    } else {
      navigate('/dashboard', { replace: true });
    }
  };

  const sendFirstCode = async (email: string) => {
    try {
      await requestSignUpCode(email, apiLocale);
      if (!isMounted()) return;
      form.resetFields(['code']);
      setVerifying(email);
    } catch (err) {
      if (!isMounted()) return;
      setError(authErrorMessage(intl, err, intl.formatMessage({ id: 'auth.code.sendFailed', defaultMessage: 'Could not send the code. Please try again.' })));
    }
  };

  const createAccount = async (email: string) => {
    try {
      const signedIn = await registerWorkspace({
        email,
        password: form.getFieldValue('password'),
        locale: apiLocale,
        code: form.getFieldValue('code'),
      });
      // false: the user started another sign-in meanwhile, which owns the session and navigation.
      if (signedIn && isMounted()) goToApp();
    } catch (err) {
      if (!isMounted()) return;
      if (authErrorCode(err) === 'SIGN_IN_REQUIRED') {
        // The account exists: sign in by email (no stale tenant code), then continue to the plan.
        const notice: LoginNotice = {
          notice: 'created',
          email,
          plan: plan.code === 'business' ? plan : undefined,
        };
        navigate('/login', { replace: true, state: notice });
        return;
      }
      const message = authErrorMessage(intl, err, intl.formatMessage({ id: 'register.failed' }));
      if (CODE_FIELD_ERRORS.has(String(authErrorCode(err)))) {
        form.setFields([{ name: 'code', errors: [message] }]);
      } else {
        setError(message);
      }
    }
  };

  const handleSubmit = async () => {
    if (loading) return;
    setLoading(true);
    setError(null);
    await (verifying ? createAccount(verifying) : sendFirstCode(form.getFieldValue('email').trim()));
    if (isMounted()) setLoading(false);
  };

  return (
    <AuthPage
      title={intl.formatMessage({ id: verifying ? 'auth.google.verifyTitle' : 'register.title' })}
      subtitle={verifying ? undefined : intl.formatMessage({ id: 'register.subtitle' })}
      footer={(
        <>
          {intl.formatMessage({ id: 'register.haveWorkspace' })}{' '}
          <Link to="/login">{intl.formatMessage({ id: 'register.signIn', defaultMessage: 'Sign in' })}</Link>
        </>
      )}
    >
      {error && (
        <Alert message={error} type="error" showIcon closable={{ 'aria-label': intl.formatMessage({ id: 'auth.close', defaultMessage: 'Close' }) }} onClose={() => setError(null)} />
      )}

      {!verifying && <GoogleSignIn mode="register" locale={locale} onSignedIn={goToApp} onError={setError} />}

      <Form<RegisterFormValues>
        form={form}
        name="register"
        layout="vertical"
        onFinish={handleSubmit}
        requiredMark={false}
      >
        {verifying ? (
          <CodeField
            purpose="register"
            locale={locale}
            email={verifying}
            validateEmail={async () => verifying}
            onError={setError}
            hint={intl.formatMessage({ id: 'register.codeSentTo' }, { email: verifying })}
          />
        ) : (
          <>
            <Form.Item
              name="email"
              label={intl.formatMessage({ id: 'auth.email', defaultMessage: 'Email' })}
              normalize={trimEmail}
              rules={[
                { required: true, message: intl.formatMessage({ id: 'auth.email.required', defaultMessage: 'Please enter your email' }) },
                { type: 'email', message: intl.formatMessage({ id: 'auth.email.invalid', defaultMessage: 'Please enter a valid email address' }) },
                { max: 191, message: intl.formatMessage({ id: 'auth.error.EMAIL_TOO_LONG', defaultMessage: 'The email address is too long.' }) },
              ]}
            >
              <Input prefix={<MailOutlined />} placeholder="you@company.com" size="large" autoComplete="email" disabled={loading} />
            </Form.Item>

            <Form.Item
              name="password"
              label={intl.formatMessage({ id: 'auth.password', defaultMessage: 'Password' })}
              rules={newPasswordRules(intl)}
            >
              <PasswordInput prefix={<LockOutlined />} placeholder={intl.formatMessage({ id: 'auth.password.placeholder', defaultMessage: 'At least 8 characters' })} size="large" autoComplete="new-password" disabled={loading} />
            </Form.Item>

            <PlanChoice value={plan} onChange={setPlan} disabled={loading} />
          </>
        )}

        <Button type="primary" htmlType="submit" loading={loading} size="large" block>
          {intl.formatMessage({ id: verifying ? 'register.finish' : plan.code === 'business' ? 'register.submitPay' : 'register.submitTrial' })}
        </Button>
        {verifying ? (
          <Button type="link" block disabled={loading} onClick={() => { setError(null); setVerifying(null); }}>
            {intl.formatMessage({ id: 'register.changeEmail' })}
          </Button>
        ) : plan.code === 'business' && (
          <div className="auth-plan__hint">{intl.formatMessage({ id: 'register.payHint' })}</div>
        )}
      </Form>
    </AuthPage>
  );
};

export default RegisterPage;
