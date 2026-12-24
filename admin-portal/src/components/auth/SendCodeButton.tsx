import React, { useEffect, useState } from 'react';
import { Button, message } from 'antd';
import { useIntl } from 'react-intl';
import apiService, { type EmailCodePurpose } from '../../services/api';
import { authErrorCode, authErrorMessage, resendWaitLabel, retryAfterSeconds } from '../../utils/authErrors';

// Resend deadlines per address, shared by every button on the page (the server's cooldown is per
// email across purposes).
const deadlines = new Map<string, number>();
// When the latest code sent from this page stops working, per purpose and address.
const sentCodes = new Map<string, number>();
const keyFor = (email: string) => email.trim().toLowerCase();
const codeWorks = (email: string, purpose: EmailCodePurpose) =>
  (sentCodes.get(`${purpose}:${keyFor(email)}`) ?? 0) > Date.now();

// Emails a code and remembers how long it works and when the next one can be requested.
const sendCode = async (email: string, purpose: EmailCodePurpose, locale: string) => {
  try {
    const res = await apiService.sendEmailCode({ email, purpose, locale: locale.startsWith('zh') ? 'zh' : 'en' });
    deadlines.set(keyFor(email), Date.now() + Math.ceil(res.resendAfterSeconds) * 1000);
    sentCodes.set(`${purpose}:${keyFor(email)}`, Date.now() + res.expiresInSeconds * 1000);
  } catch (err) {
    const wait = authErrorCode(err) === 'RESEND_COOLDOWN' ? retryAfterSeconds(err) : undefined;
    if (wait) deadlines.set(keyFor(email), Date.now() + wait * 1000);
    throw err;
  }
};

// Makes sure that the address has a sign-up code. While the next code has to wait, a code sent
// from this page still works, so going back and forth sends no second email.
export const requestSignUpCode = async (email: string, locale: string) => {
  if (codeWorks(email, 'register') && (deadlines.get(keyFor(email)) ?? 0) > Date.now()) return;
  try {
    await sendCode(email, 'register', locale);
  } catch (err) {
    if (authErrorCode(err) !== 'RESEND_COOLDOWN' || !codeWorks(email, 'register')) throw err;
  }
};

interface SendCodeButtonProps {
  purpose: EmailCodePurpose;
  locale: string;
  // The address currently entered, used to show that address's countdown.
  email: string | undefined;
  // Validates the email field and returns the address to send to, or undefined.
  validateEmail: () => Promise<string | undefined>;
  onError?: (message: string | null) => void;
}

// Requests an email verification code (contract §4.1 item 6) and shows the resend countdown.
const SendCodeButton: React.FC<SendCodeButtonProps> = ({ purpose, locale, email, validateEmail, onError }) => {
  const intl = useIntl();
  const [sending, setSending] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const key = email ? keyFor(email) : '';
  // The address in the field now, read after an await.
  const currentKey = React.useRef(key);
  currentKey.current = key;
  const mounted = React.useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // Re-read the clock when the address changes, so a stored deadline is not compared with an
  // old time.
  useEffect(() => setNow(Date.now()), [key]);
  const remaining = key ? Math.max(0, Math.ceil(((deadlines.get(key) ?? 0) - now) / 1000)) : 0;

  useEffect(() => {
    if (remaining <= 0) return undefined;
    // Derived from the deadline, so a throttled background tab does not drift.
    const timer = window.setTimeout(() => setNow(Date.now()), 500);
    return () => window.clearTimeout(timer);
  }, [remaining, now]);

  const send = async () => {
    const target = await validateEmail();
    if (!target) return;
    const targetKey = keyFor(target);
    setSending(true);
    onError?.(null);
    try {
      await sendCode(target, purpose, locale);
      if (!mounted.current) return;
      // Feedback is only for the address still in the field.
      if (currentKey.current !== targetKey) return;
      message.success(intl.formatMessage({ id: 'auth.code.sent', defaultMessage: 'If the address can receive it, a code is on its way. Check your inbox.' }));
    } catch (err) {
      // An answer about an address the user has since changed is not shown next to the new one.
      if (!mounted.current || currentKey.current !== targetKey) return;
      onError?.(authErrorMessage(intl, err, intl.formatMessage({ id: 'auth.code.sendFailed', defaultMessage: 'Could not send the code. Please try again.' })));
    } finally {
      if (mounted.current) {
        setNow(Date.now());
        setSending(false);
      }
    }
  };

  return (
    <Button size="large" onClick={send} loading={sending} disabled={remaining > 0} data-testid="send-code">
      {remaining > 0
        ? resendWaitLabel(intl, remaining)
        : codeWorks(key, purpose)
          ? intl.formatMessage({ id: 'auth.code.resend', defaultMessage: 'Resend code' })
          : intl.formatMessage({ id: 'auth.code.send', defaultMessage: 'Send code' })}
    </Button>
  );
};

export default SendCodeButton;
