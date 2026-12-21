import React, { useRef, useState } from 'react';
import { Alert, Button, Form, Input, InputNumber, Modal, Result, Space, Typography } from 'antd';
import { useIntl } from 'react-intl';
import apiService from '../../services/api';
import { authErrorCode, authErrorMessage, retryAfterSeconds } from '../../utils/authErrors';

type Fields = { email: string; tenantId?: number; caseReference?: string; code?: string };
type Stage = 'start' | 'current' | 'new' | 'pending' | 'complete';

export default function MailboxChangeDialog({ recovery, onClose }: { recovery: boolean; onClose: () => void }) {
  const intl = useIntl();
  const t = (key: string, values?: Record<string, string | number>) =>
    intl.formatMessage({ id: `mailbox.${key}` }, values);
  const [form] = Form.useForm<Fields>();
  const [stage, setStage] = useState<Stage>('start');
  const [target, setTarget] = useState<Fields>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);

  const finish = () => {
    if (pending.current) return;
    if (stage === 'complete' && !recovery) {
      apiService.clearAuth();
      window.location.assign('/forgot-password');
    } else onClose();
  };

  const submit = async (fields: Fields) => {
    if (pending.current || stage === 'complete' || stage === 'pending') return;
    const identity = target ?? {
      email: fields.email.trim(),
      ...(recovery ? { tenantId: fields.tenantId, caseReference: fields.caseReference?.trim() } : {}),
    };
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await apiService.changeMailbox(stage === 'new' ? 'confirm' : 'send-code', {
        ...identity,
        locale: intl.locale,
        ...(stage !== 'start' ? { code: fields.code } : {}),
      });
      setTarget(identity);
      form.resetFields(['code']);
      setStage(result.stage);
      if (result.stage === 'complete' && !recovery) apiService.clearAuth();
    } catch (err) {
      const code = authErrorCode(err);
      const seconds = retryAfterSeconds(err);
      if (seconds) setError(t('wait', { seconds }));
      else if (code === 'ACCOUNT_EMAIL_CHANGED') setError(t('changed'));
      else if (code === 'ACCOUNT_RECOVERY_REQUIRED') setError(t('recoveryNeeded'));
      else setError(authErrorMessage(intl, err, t('failure')));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const action = stage === 'new' ? 'confirm' : stage === 'current' || recovery ? 'sendNew' : 'sendOld';
  return (
    <Modal open title={t(recovery ? 'recover' : 'change')} maskClosable={false}
      closable={!busy} keyboard={!busy} onCancel={finish} footer={null} width={480}>
      {stage === 'pending' ? (
        <Result status="info" title={t('pending')} subTitle={t('pendingText', { email: target!.email })}
          extra={<Button type="primary" onClick={finish}>{t('close')}</Button>} />
      ) : stage === 'complete' ? (
        <Result status="success" title={t('done')} subTitle={t('doneText', { email: target!.email })}
          extra={<Button type="primary" onClick={finish}>{t(recovery ? 'close' : 'reset')}</Button>} />
      ) : (
        <Form layout="vertical" form={form} onFinish={submit} disabled={busy} requiredMark={false}>
          <Typography.Paragraph style={{ overflowWrap: 'anywhere' }}>
            {stage === 'start' ? t(recovery ? 'manual' : 'intro') :
              t(stage === 'current' ? 'currentHint' : 'newHint', { email: target!.email })}
          </Typography.Paragraph>
          {stage === 'start' && <>
            {recovery && <>
              <Form.Item name="tenantId" label={t('workspace')} rules={[{ required: true, type: 'integer', min: 1 }]}>
                <InputNumber min={1} precision={0} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="caseReference" label={t('case')} rules={[{
                required: true, pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{2,95}$/, message: t('caseInvalid'),
              }]}>
                <Input maxLength={96} autoComplete="off" />
              </Form.Item>
            </>}
            <Form.Item name="email" label={t('target')} rules={[{
              required: true, type: 'email', message: t('emailInvalid'),
            }]}>
              <Input type="email" maxLength={191} autoComplete="off" />
            </Form.Item>
          </>}
          {stage !== 'start' && (
            <Form.Item name="code" key={stage} label={t(stage === 'current' ? 'currentCode' : 'newCode')}
              rules={[{ required: true, pattern: /^[0-9]{6}$/, message: t('codeInvalid') }]}>
              <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} />
            </Form.Item>
          )}
          {(stage === 'start' || stage === 'new') && <Alert showIcon type="warning" message={t('impact')} />}
          {error && <Alert role="alert" showIcon type="error" message={error} style={{ marginTop: 12 }} />}
          <Space wrap style={{ marginTop: 20 }}>
            <Button type="primary" htmlType="submit" loading={busy}>{t(action)}</Button>
            {stage !== 'start' && <Button onClick={() => {
              setStage('start'); setTarget(undefined); setError(''); form.resetFields();
            }}>{t('restart')}</Button>}
            <Button onClick={finish}>{t('cancel')}</Button>
          </Space>
        </Form>
      )}
    </Modal>
  );
}
