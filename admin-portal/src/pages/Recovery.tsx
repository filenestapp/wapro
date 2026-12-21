import React, { useRef, useState } from 'react';
import { Alert, Button, Card, Form, Input, Result, Typography } from 'antd';
import { useIntl } from 'react-intl';
import { getApiBaseUrl } from '../services/api';

type Proof = { email: string; code: string };

export default function RecoveryPage({ token }: { token: string }) {
  const intl = useIntl();
  const t = (key: string, values?: Record<string, string>) =>
    intl.formatMessage({ id: `mailbox.${key}` }, values);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [completed, setCompleted] = useState('');
  const valid = /^[a-f0-9]{64}$/.test(token);
  const submit = async ({ email, code }: Proof) => {
    if (!valid || submitting.current || completed) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      // Keep recovery independent of any signed-in operator or local account.
      const response = await fetch(getApiBaseUrl().replace(/\/$/, '') + '/admin/auth/email/recovery/confirm', {
        method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), code, token }),
      });
      if (response.status >= 500) return setError(t('failure'));
      if (response.status === 429) return setError(t('rateLimit'));
      if (response.ok && (await response.json())?.data?.stage === 'complete') setCompleted(email.trim());
      else setError(t('recipientError'));
    } catch {
      setError(t('failure'));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return (
    <main style={{ maxWidth: 500, margin: '4vh auto', padding: 12, overflowWrap: 'anywhere' }}>
      <Card>
        <Typography.Text type="secondary">WAPro</Typography.Text>
        <Typography.Title level={2}>{t('recipient')}</Typography.Title>
        {!valid ? <Alert type="warning" message={t('missingLink')} /> : completed ? (
          <Result status="success" title={t('done')} subTitle={t('doneText', { email: completed })}
            extra={<Button type="primary" href="/forgot-password">{t('reset')}</Button>} />
        ) : (
          <Form layout="vertical" onFinish={submit} disabled={busy} requiredMark={false}>
            <Typography.Paragraph>{t('recipientHelp')}</Typography.Paragraph>
            <Form.Item name="email" label={t('target')} rules={[{ required: true, type: 'email', message: t('emailInvalid') }]}>
              <Input type="email" autoComplete="email" maxLength={191} />
            </Form.Item>
            <Form.Item name="code" label={t('newCode')} rules={[{ required: true, pattern: /^[0-9]{6}$/, message: t('codeInvalid') }]}>
              <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} />
            </Form.Item>
            <Alert message={t('impact')} type="warning" showIcon />
            {error && <Alert role="alert" type="error" message={error} style={{ marginTop: 12 }} />}
            <Button type="primary" block htmlType="submit" loading={busy} style={{ marginTop: 18 }}>{t('confirm')}</Button>
          </Form>
        )}
      </Card>
    </main>
  );
}
