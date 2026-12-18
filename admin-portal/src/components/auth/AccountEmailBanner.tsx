import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Form, Input, Modal, Space, message } from 'antd';
import { useIntl } from 'react-intl';
import apiService, { ApiError, type AccountEmailStatus } from '../../services/api';
import { authErrorCode, authErrorMessage, retryAfterSeconds } from '../../utils/authErrors';
import { codeRules } from './codeRules';

// Contract §4.1 item 10 (#64, #72): a workspace admin verifies the workspace's account email, or
// binds one when the workspace has none (a WhatsApp-only workspace). Shown above every page once the
// server enforces verification (status.verificationRequired) or refused a request with 403
// EMAIL_VERIFICATION_REQUIRED; while enforcement is off nothing changes. Binding creates the
// workspace's account owner, so only the built-in admin role is offered it (canBind).

type Step = 'verify' | 'bind' | 'error';

interface FormValues {
  email?: string;
  code?: string;
}

const apiLocale = (locale: string) => (locale.startsWith('zh') ? 'zh' : 'en');

const AccountEmailBanner: React.FC<{ locale: string; canBind: boolean }> = ({ locale, canBind }) => {
  const intl = useIntl();
  const [form] = Form.useForm<FormValues>();
  const [status, setStatus] = useState<AccountEmailStatus | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusyState] = useState(false);
  // Read synchronously, so a double click cannot start a second request.
  const busyRef = useRef(false);
  const setBusy = (next: boolean) => {
    busyRef.current = next;
    setBusyState(next);
  };
  const [error, setError] = useState<string | null>(null);
  // The server refused a request until the email is verified (enforcement is on).
  const [required, setRequired] = useState(false);
  const [codeSentTo, setCodeSentTo] = useState('');
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const mounted = useRef(true);
  // Each status load takes a number; an older reply is ignored.
  const generation = useRef(0);
  const remaining = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const email = Form.useWatch('email', form);

  // Moving to another step (or another mailbox) starts a new challenge.
  const resetChallenge = useCallback(() => {
    setCodeSentTo('');
    setResendAt(0);
    form.resetFields(['code']);
  }, [form]);

  // reconcile: this load follows a refusal or a failed action, so finding the email verified
  // means the page must reload what was refused.
  const load = useCallback(async (reconcile = false): Promise<boolean> => {
    const current = ++generation.current;
    try {
      const next = await apiService.getAccountEmailStatus();
      if (!mounted.current || current !== generation.current) return false;
      if (next.emailVerified && reconcile) {
        window.location.reload();
        return false;
      }
      setStatus(next);
      setStep((prev) => {
        const step = next.emailVerified ? null : 'verify';
        if (prev !== step) resetChallenge();
        return step;
      });
      if (next.verificationRequired && !next.emailVerified) setRequired(true);
      return !next.emailVerified;
    } catch (err) {
      if (!mounted.current || current !== generation.current) return false;
      // A workspace without an account email binds one; another failure offers a retry once
      // verification is known to be needed.
      setStatus(null);
      const bind = authErrorCode(err) === 'NO_ACCOUNT_EMAIL';
      // An ungated page may never trigger a 403. The status endpoint carries
      // the enforcement flag on its 409 response for WhatsApp-only workspaces.
      if (bind && err instanceof ApiError && err.data?.verificationRequired === true) {
        setRequired(true);
      }
      setStep((prev) => {
        const step: Step = bind ? 'bind' : 'error';
        if (prev !== step) resetChallenge();
        return step;
      });
      return true;
    }
  }, [resetChallenge]);

  useEffect(() => {
    mounted.current = true;
    load();
    const onRequired = () => {
      setRequired(true);
      if (busyRef.current) return;
      load(true).then((pending) => {
        if (pending && mounted.current) setOpen(true);
      });
    };
    window.addEventListener('admin:email-verification-required', onRequired);
    return () => {
      mounted.current = false;
      window.removeEventListener('admin:email-verification-required', onRequired);
    };
  }, [load]);

  useEffect(() => {
    if (remaining <= 0) return undefined;
    const timer = window.setTimeout(() => setNow(Date.now()), 500);
    return () => window.clearTimeout(timer);
  }, [remaining, now]);

  useEffect(() => setError(null), [locale]);

  if (!step || !required) return null;

  if (step === 'error') {
    return (
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 16 }}
        message={intl.formatMessage({ id: 'accountEmail.statusFailed', defaultMessage: 'Verify the account email to keep using paid features. Its status could not be loaded.' })}
        action={(
          <Button size="small" onClick={() => load(true)}>
            {intl.formatMessage({ id: 'accountEmail.retry', defaultMessage: 'Try again' })}
          </Button>
        )}
      />
    );
  }

  const sendCode = async () => {
    if (busyRef.current) return;
    setError(null);
    let target = '';
    if (step === 'bind') {
      try {
        target = (await form.validateFields(['email'])).email?.trim() ?? '';
      } catch {
        return;
      }
    }
    setBusy(true);
    try {
      if (step === 'bind') {
        await apiService.sendAttachEmailCode(target, apiLocale(locale));
        setCodeSentTo(target.toLowerCase());
      } else {
        const next = await apiService.sendAccountVerificationCode(apiLocale(locale));
        setStatus(next);
        if (next.emailVerified) {
          window.location.reload();
          return;
        }
        setCodeSentTo(next.emailHint);
      }
      setResendAt(Date.now() + 60_000);
      setNow(Date.now());
      message.success(intl.formatMessage({ id: 'auth.code.sent', defaultMessage: 'If the address can receive it, a code is on its way. Check your inbox.' }));
    } catch (err) {
      const code = authErrorCode(err);
      const wait = code === 'RESEND_COOLDOWN' ? retryAfterSeconds(err) : undefined;
      if (wait) {
        setResendAt(Date.now() + wait * 1000);
        setNow(Date.now());
      }
      if (code === 'ACCOUNT_EMAIL_EXISTS' || code === 'NO_ACCOUNT_EMAIL') {
        await load(true);
      }
      setError(authErrorMessage(intl, err, intl.formatMessage({ id: 'auth.code.sendFailed', defaultMessage: 'Could not send the code. Please try again.' })));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const confirm = async (values: FormValues) => {
    if (busyRef.current) return;
    setError(null);
    setBusy(true);
    try {
      const next = step === 'bind'
        ? await apiService.confirmAttachEmail((values.email ?? '').trim(), values.code ?? '')
        : await apiService.confirmAccountVerification(values.code ?? '');
      if (!mounted.current) return;
      generation.current += 1;
      setStatus(next);
      setStep(null);
      setOpen(false);
      form.resetFields();
      message.success(intl.formatMessage(
        { id: 'accountEmail.verified', defaultMessage: 'The account email {email} is verified.' },
        { email: next.emailHint },
      ));
      // Reload so the profile, entitlements and pages that were refused load again.
      window.setTimeout(() => window.location.reload(), 1200);
    } catch (err) {
      const code = authErrorCode(err);
      if (code === 'ACCOUNT_EMAIL_EXISTS' || code === 'NO_ACCOUNT_EMAIL') {
        await load(true);
      }
      setError(authErrorMessage(intl, err, intl.formatMessage({ id: 'accountEmail.failed', defaultMessage: 'Could not verify the email. Please try again.' })));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const bindEmailChanged = step === 'bind' && codeSentTo !== '' && (email ?? '').trim().toLowerCase() !== codeSentTo;
  const title = step === 'bind'
    ? intl.formatMessage({ id: 'accountEmail.bindTitle', defaultMessage: 'Add an account email' })
    : intl.formatMessage({ id: 'accountEmail.verifyTitle', defaultMessage: 'Verify your account email' });

  return (
    <>
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 16 }}
        message={step === 'bind' && !canBind
          ? intl.formatMessage({ id: 'accountEmail.bindNeedsAdmin', defaultMessage: 'This workspace has no account email yet. Ask a workspace admin to add one.' })
          : step === 'bind'
          ? intl.formatMessage({ id: 'accountEmail.bindBanner', defaultMessage: 'This workspace has no account email yet. Add one so the account can be recovered and paid features keep working.' })
          : intl.formatMessage(
            { id: 'accountEmail.verifyBanner', defaultMessage: 'Verify the account email {email} to keep using paid features.' },
            { email: status?.emailHint ?? '' },
          )}
        action={step === 'bind' && !canBind ? undefined : (
          <Button size="small" type="primary" onClick={() => setOpen(true)}>
            {step === 'bind'
              ? intl.formatMessage({ id: 'accountEmail.bindCta', defaultMessage: 'Add email' })
              : intl.formatMessage({ id: 'accountEmail.verifyCta', defaultMessage: 'Verify email' })}
          </Button>
        )}
      />
      <Modal
        open={open && (step !== 'bind' || canBind)}
        title={title}
        onCancel={() => !busy && setOpen(false)}
        footer={null}
        destroyOnClose={false}
      >
        <Form form={form} layout="vertical" name="account_email" onFinish={confirm} requiredMark={false}>
          <p>
            {step === 'bind'
              ? intl.formatMessage({ id: 'accountEmail.bindIntro', defaultMessage: 'Add an email for this workspace and confirm it with the code we send. To sign in with it later, set a password with "Forgot password".' })
              : intl.formatMessage(
                { id: 'accountEmail.verifyIntro', defaultMessage: 'We send a 6-digit code to {email}.' },
                { email: status?.emailHint ?? '' },
              )}
          </p>
          {step === 'bind' && (
            <Form.Item
              name="email"
              label={intl.formatMessage({ id: 'accountEmail.emailLabel', defaultMessage: 'Email' })}
              rules={[
                { required: true, message: intl.formatMessage({ id: 'auth.error.INVALID_EMAIL', defaultMessage: 'Enter a valid email address.' }) },
                { type: 'email', message: intl.formatMessage({ id: 'auth.error.INVALID_EMAIL', defaultMessage: 'Enter a valid email address.' }) },
              ]}
            >
              <Input autoComplete="email" placeholder="you@company.com" />
            </Form.Item>
          )}
          <Form.Item label={intl.formatMessage({ id: 'auth.code.label', defaultMessage: 'Verification code' })} required>
            <Space.Compact style={{ width: '100%' }}>
              <Form.Item name="code" noStyle rules={codeRules(intl)} normalize={(value: string) => (value || '').replace(/\s+/g, '').slice(0, 6)}>
                <Input inputMode="numeric" autoComplete="one-time-code" placeholder="123456" aria-label={intl.formatMessage({ id: 'auth.code.label', defaultMessage: 'Verification code' })} />
              </Form.Item>
              <Button onClick={sendCode} loading={busy && !codeSentTo} disabled={busy || remaining > 0}>
                {remaining > 0
                  ? intl.formatMessage({ id: 'auth.code.resendIn', defaultMessage: 'Resend in {seconds}s' }, { seconds: remaining })
                  : codeSentTo
                    ? intl.formatMessage({ id: 'auth.code.resend', defaultMessage: 'Resend code' })
                    : intl.formatMessage({ id: 'auth.code.send', defaultMessage: 'Send code' })}
              </Button>
            </Space.Compact>
          </Form.Item>
          {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
          <Button type="primary" htmlType="submit" block loading={busy} disabled={busy || bindEmailChanged}>
            {step === 'bind'
              ? intl.formatMessage({ id: 'accountEmail.bindSubmit', defaultMessage: 'Add and verify email' })
              : intl.formatMessage({ id: 'accountEmail.verifySubmit', defaultMessage: 'Verify email' })}
          </Button>
        </Form>
      </Modal>
    </>
  );
};

export default AccountEmailBanner;
