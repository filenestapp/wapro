import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Form, Input, Result, Space, Spin, Typography } from 'antd';
import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { useIntl } from 'react-intl';
import AuthLocaleSwitch from '../components/auth/AuthLocaleSwitch';
import PasswordInput from '../components/auth/PasswordInput';
import { newPasswordRules } from '../components/auth/codeRules';
import { useLocale } from '../contexts/LocaleContext';
import { useT } from '../i18n/useT';
import { ApiError, getApiBaseUrl } from '../services/api';
import { authErrorMessage } from '../utils/authErrors';

interface Invitation {
  workspaceName: string;
  email: string;
  handover: boolean;
}

interface JoinForm {
  displayName: string;
  password: string;
  consent: boolean;
}

const invalidLink = () => new ApiError('Invalid invitation', 'INVITATION_INVALID', undefined, 400);

// Independent of an administrator who is signed in to this browser.
const send = async (action: 'inspect' | 'accept', body: object): Promise<Invitation> => {
  const response = await fetch(`${getApiBaseUrl().replace(/\/$/, '')}/api/auth/invitations/${action}`, {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const reply = await response.json().catch(() => null);
  if (!response.ok || typeof reply?.data?.email !== 'string') {
    throw new ApiError(reply?.message || 'Request failed', reply?.code || response.status, reply, response.status);
  }
  return reply.data;
};

/** The page behind the link of an invitation email (contract §4.1 item 12). */
const AcceptInvitationPage: React.FC<{ token: string }> = ({ token }) => {
  const intl = useIntl();
  const t = useT();
  const { locale } = useLocale();
  const [form] = Form.useForm<JoinForm>();
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState(false);
  const submitting = useRef(false);

  useEffect(() => {
    if (!token) {
      setProblem(invalidLink());
      return undefined;
    }
    let current = true;
    setProblem(null);
    send('inspect', { token })
      .then(next => { if (current) setInvitation(next); })
      .catch(error => { if (current) setProblem(error); });
    return () => { current = false; };
  }, [token, attempt]);

  const join = async (values: JoinForm) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setProblem(null);
    try {
      setInvitation(await send('accept', { ...values, displayName: values.displayName.trim(), token, locale }));
      setJoined(true);
    } catch (error) {
      setProblem(error);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const invalid = problem instanceof ApiError && problem.code === 'INVITATION_INVALID';
  const problemText = () => {
    if (problem instanceof ApiError && problem.code === 'SEAT_LIMIT_REACHED') return t('join.full');
    // fetch reports an unreachable server as a TypeError.
    if (problem instanceof TypeError) return t('auth.error.NETWORK');
    return authErrorMessage(intl, problem, t('join.failed'));
  };

  const content = () => {
    if (invalid) return <Result status="warning" title={t('join.invalid')} subTitle={t('join.invalid.help')} />;
    if (!invitation) {
      return problem
        ? <Alert type="error" showIcon message={problemText()} action={<Button size="small" onClick={() => setAttempt(attempt + 1)}>{t('common.retry')}</Button>} />
        : <div className="portal-loading"><Spin size="large" aria-label={t('join.loading')} /></div>;
    }
    if (joined) {
      return (
        <Result
          status="success"
          title={t('join.done', { workspace: invitation.workspaceName })}
          subTitle={t('join.done.help', { email: invitation.email })}
        />
      );
    }
    return (
      <Form<JoinForm> form={form} layout="vertical" onFinish={join} requiredMark={false} disabled={busy}>
        <Typography.Paragraph>
          {t('join.for', { email: invitation.email })}
          {invitation.handover && ` ${t('join.handover')}`}
        </Typography.Paragraph>
        <Form.Item
          name="displayName"
          label={t('register.displayName')}
          rules={[{ required: true, whitespace: true, message: t('register.displayName.required') }]}
        >
          <Input prefix={<UserOutlined />} size="large" autoComplete="name" maxLength={255} />
        </Form.Item>
        {/* Lets a password manager save the password for the right account. */}
        <input type="email" name="email" autoComplete="username" value={invitation.email} readOnly hidden />
        <Form.Item name="password" label={t('auth.password')} rules={newPasswordRules(intl)} hasFeedback>
          <PasswordInput prefix={<LockOutlined />} size="large" autoComplete="new-password" />
        </Form.Item>
        <Alert type="warning" showIcon message={t('join.consent.title')} description={t('join.consent.help')} />
        <Form.Item
          name="consent"
          valuePropName="checked"
          style={{ margin: '12px 0' }}
          rules={[{ validator: (_, value) => (value ? Promise.resolve() : Promise.reject(new Error(t('join.consent.required')))) }]}
        >
          <Checkbox>{t('join.consent')}</Checkbox>
        </Form.Item>
        {problem !== null && <Alert role="alert" type="error" showIcon message={problemText()} style={{ marginBottom: 12 }} />}
        <Button type="primary" htmlType="submit" loading={busy} size="large" block>{t('join.submit')}</Button>
      </Form>
    );
  };

  return (
    <div className="auth-page">
      <main className="auth-page__panel">
        <Space direction="vertical" size="large" style={{ width: '100%', overflowWrap: 'anywhere' }}>
          <AuthLocaleSwitch />
          <div className="auth-page__heading">
            <span className="auth-page__brand-mark">WA</span>
            {!joined && !invalid && (
              <Typography.Title level={2} style={{ marginBottom: 0 }}>
                {invitation ? t('join.title', { workspace: invitation.workspaceName }) : t('join.title.plain')}
              </Typography.Title>
            )}
          </div>
          {content()}
        </Space>
      </main>
    </div>
  );
};

export default AcceptInvitationPage;
