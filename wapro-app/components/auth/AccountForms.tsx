'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { apiClient, type AccountAuthResult } from '@/lib/api';
import { authErrorCode, authErrorMsg, CODE_FIELD_ERRORS, type Msg } from '@/lib/authErrors';
import { useI18n } from '@/components/I18nProvider';
import CodeField, { requestSignUpCode } from './CodeField';
import {
  ErrorBox, NoticeBox, PrimaryButton, TextField, apiLocale, focusFirstInvalid, isValidEmail, linkButtonClass,
  passwordProblem, useHydrated,
} from './ui';

type Mode = 'login' | 'register' | 'reset';

/**
 * One sign-in at a time on the page (email, Google or WhatsApp code): start() begins an attempt
 * and ends any earlier one; only the current attempt may sign in or show its result.
 */
export interface Attempts {
  start: () => number;
  isCurrent: (id: number) => boolean;
  /** Another sign-in method is running: this form waits. */
  locked: boolean;
  onBusyChange: (busy: boolean) => void;
}

interface FormProps {
  attempts: Attempts;
  /** Starts the session for the current attempt. */
  /** Resolves once the page has moved on, so that the form stays busy until then. */
  onSignedIn: (result: AccountAuthResult) => void | Promise<void>;
}

type FieldName = 'email' | 'password' | 'confirm' | 'code';
type FieldErrors = Partial<Record<FieldName, Msg>>;
// The inputs' `name`s, in screen order, for focusing the first invalid one.
const FIELD_INPUT: Record<FieldName, string> = { email: 'email', password: 'password', confirm: 'confirm-password', code: 'code' };

function useFormState(attempts: Attempts) {
  const { t } = useI18n();
  const hydrated = useHydrated();
  const formRef = useRef<HTMLFormElement>(null);
  const [busy, setBusyState] = useState(false);
  const [error, setError] = useState<Msg | null>(null);
  const [fields, setFields] = useState<FieldErrors>({});
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const setBusy = (value: boolean) => {
    setBusyState(value);
    attempts.onBusyChange(value);
  };
  // The request is over (even if a newer attempt replaced it): this form is usable again.
  const endBusy = () => {
    if (mounted.current) setBusy(false);
  };
  const show = (m?: Msg | null) => (m ? t(m.key, m.vars) : undefined);
  // Fields to focus once the form is enabled again (a disabled field cannot take focus).
  const [focusNext, setFocusNext] = useState<string[] | null>(null);
  /** Sets the field errors; returns true (and focuses the first) when there are any. */
  const invalid = (next: FieldErrors, order: FieldName[]) => {
    setFields(next);
    const bad = order.filter((name) => next[name]);
    if (bad.length) setFocusNext(bad.map((name) => FIELD_INPUT[name]));
    return bad.length > 0;
  };
  // Disabled in the exported HTML (before React runs, a native submit must not happen) and while
  // this or another sign-in is running.
  const disabled = !hydrated || busy || attempts.locked;
  useEffect(() => {
    if (!focusNext || disabled) return;
    focusFirstInvalid(formRef.current, focusNext);
    setFocusNext(null);
  }, [focusNext, disabled]);
  return { t, formRef, busy, setBusy, endBusy, error, setError, fields, setFields, show, invalid, setFocusNext, disabled };
}

// Native submission is never used: POST (never a URL with the password) to nowhere useful.
const formProps = { method: 'post', action: '#', noValidate: true } as const;

/** Email + password sign-in (contract §4.1 item 3). */
export function EmailSignInForm({ attempts, onSignedIn, onSwitch, initialEmail, notice }: FormProps & {
  onSwitch: (mode: Mode, email: string) => void;
  initialEmail?: string;
  notice?: Msg | null;
}) {
  const f = useFormState(attempts);
  const { t } = f;
  const [email, setEmail] = useState(initialEmail || '');
  const [password, setPassword] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.disabled) return;
    f.setError(null);
    if (f.invalid({
      ...(isValidEmail(email) ? {} : { email: { key: 'auth.error.emailInvalid' } }),
      ...(password ? {} : { password: { key: 'auth.error.passwordRequired' } }),
    }, ['email', 'password'])) return;
    const id = attempts.start();
    f.setBusy(true);
    try {
      const result = await apiClient.loginWithEmail(email.trim(), password);
      if (attempts.isCurrent(id)) await onSignedIn(result);
    } catch (err) {
      if (!attempts.isCurrent(id)) return;
      setPassword('');
      f.setError(authErrorMsg(err, 'login'));
    } finally {
      f.endBusy();
    }
  };

  return (
    <form ref={f.formRef} onSubmit={submit} className="space-y-4" {...formProps}>
      {notice && <NoticeBox>{f.show(notice)}</NoticeBox>}
      <fieldset disabled={f.disabled} className="space-y-4">
        <TextField
          label={t('auth.emailLabel')}
          type="email"
          name="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={f.show(f.fields.email)}
        />
        <TextField
          label={t('auth.passwordLabel')}
          type="password"
          name="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={f.show(f.fields.password)}
        />
      </fieldset>
      <div className="flex justify-end -mt-1">
        <button type="button" className={linkButtonClass} disabled={f.disabled} onClick={() => onSwitch('reset', email)}>
          {t('auth.forgotPassword')}
        </button>
      </div>
      {f.error && <ErrorBox>{f.show(f.error)}</ErrorBox>}
      <PrimaryButton busy={f.busy} busyLabel={t('auth.signingIn')} disabled={f.disabled}>
        {t('auth.signIn')}
      </PrimaryButton>
      <p className="text-sm text-center text-[#46435C]">
        {t('auth.noAccount')}{' '}
        <button type="button" className={linkButtonClass} disabled={f.disabled} onClick={() => onSwitch('register', email)}>
          {t('auth.createAccount')}
        </button>
      </p>
    </form>
  );
}

export type SignUpPlan = { code: 'pro' | 'business'; interval: 'month' | 'year' };
// Business prices (contract §1.1). Stripe shows the amount again before the payment.
const BUSINESS_PRICE = { month: '$49', year: '$470' } as const;

/** Radio inputs styled as a row of choices. */
function Choices<T extends string>({ name, legend, hideLegend, value, options, onChange, className, itemClass }: {
  name: string;
  legend: string;
  hideLegend?: boolean;
  value: T;
  options: { value: T; content: ReactNode }[];
  onChange: (value: T) => void;
  className: string;
  itemClass: string;
}) {
  return (
    <fieldset>
      <legend className={hideLegend ? 'sr-only' : 'block text-sm font-medium text-[#16132B] mb-2'}>{legend}</legend>
      <div className={className}>
        {options.map((option) => (
          <label
            key={option.value}
            className={`cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#5B3BEA] has-[:focus-visible]:ring-offset-1 has-[:disabled]:cursor-not-allowed ${itemClass}`}
          >
            <input type="radio" className="sr-only" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
            {option.content}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function PlanChoice({ value, onChange }: { value: SignUpPlan; onChange: (plan: SignUpPlan) => void }) {
  const { t } = useI18n();
  const card = (title: string, ...lines: string[]) => (
    <>
      <span className="block text-sm font-semibold text-[#16132B]">{title}</span>
      {lines.map((line) => <span key={line} className="block text-xs text-[#46435C]">{line}</span>)}
    </>
  );
  return (
    <div className="space-y-3">
      <Choices
        name="plan"
        legend={t('auth.planLabel')}
        value={value.code}
        onChange={(code) => onChange({ ...value, code })}
        options={[
          { value: 'pro', content: card('Pro', t('auth.planProUse'), t('auth.planProTrial')) },
          { value: 'business', content: card('Business', t('auth.planBusinessUse'), t('auth.planBusinessPrice')) },
        ]}
        className="grid grid-cols-2 gap-3"
        itemClass="rounded-xl border-2 border-[#E8E6F2] p-3 has-[:checked]:border-[#5B3BEA] has-[:checked]:bg-[#FAF9FF]"
      />
      {value.code === 'business' && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Choices
            name="interval"
            legend={t('auth.intervalLabel')}
            hideLegend
            value={value.interval}
            onChange={(interval) => onChange({ ...value, interval })}
            options={[{ value: 'month', content: t('auth.monthly') }, { value: 'year', content: t('auth.yearly') }]}
            className="inline-flex gap-1 rounded-xl bg-[#F3F0FF] p-1"
            itemClass="rounded-lg px-3 py-1.5 text-xs font-semibold text-[#4A2BC9] has-[:checked]:bg-[#5B3BEA] has-[:checked]:text-white"
          />
          <span className="text-sm font-semibold text-[#16132B]">
            {t(value.interval === 'year' ? 'auth.perYear' : 'auth.perMonth', { price: BUSINESS_PRICE[value.interval] })}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Sign-up in two steps (contract §4.1 items 2 and 6): email and password, then the emailed code.
 * The account is created with the code. The password stays in this form until then.
 */
export function RegisterForm({ attempts, onSignedIn, onSwitch, onStep, initialEmail, plan, onPlanChange }: FormProps & {
  onSwitch: (mode: Mode, email: string) => void;
  /** Tells the page which step is shown. */
  onStep: (verifying: boolean) => void;
  initialEmail?: string;
  plan: SignUpPlan;
  onPlanChange: (plan: SignUpPlan) => void;
}) {
  const f = useFormState(attempts);
  const { t } = f;
  const { i18n } = useI18n();
  const [email, setEmail] = useState(initialEmail || '');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSending, setCodeSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const locale = apiLocale(i18n.language);

  const goTo = (next: boolean) => {
    setVerifying(next);
    setCode('');
    f.setError(null);
    f.setFields({});
    f.setFocusNext([next ? 'code' : 'email']);
    onStep(next);
  };

  const sendFirstCode = async () => {
    const pw = passwordProblem(password);
    if (f.invalid({
      ...(isValidEmail(email) ? {} : { email: { key: 'auth.error.emailInvalid' } }),
      ...(pw ? { password: { key: pw } } : {}),
    }, ['email', 'password'])) return;
    const id = attempts.start();
    f.setBusy(true);
    try {
      await requestSignUpCode(email, locale);
      if (attempts.isCurrent(id)) goTo(true);
    } catch (err) {
      if (attempts.isCurrent(id)) f.setError(authErrorMsg(err, 'code'));
    } finally {
      f.endBusy();
    }
  };

  const createAccount = async (value: string) => {
    if (f.disabled || codeSending) return;
    f.setError(null);
    if (f.invalid(/^\d{6}$/.test(value) ? {} : { code: { key: 'auth.error.codeRequired' } }, ['code'])) return;
    const id = attempts.start();
    f.setBusy(true);
    try {
      const result = await apiClient.registerWithEmail({ email: email.trim(), password, locale, code: value });
      if (attempts.isCurrent(id)) await onSignedIn(result);
    } catch (err) {
      if (!attempts.isCurrent(id)) return;
      const message = authErrorMsg(err, 'register');
      if (CODE_FIELD_ERRORS.has(String(authErrorCode(err)))) f.invalid({ code: message }, ['code']);
      else f.setError(message);
    } finally {
      f.endBusy();
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.disabled) return;
    f.setError(null);
    if (verifying) void createAccount(code);
    else void sendFirstCode();
  };

  if (verifying) {
    return (
      <form key="code" ref={f.formRef} onSubmit={submit} className="space-y-4" {...formProps}>
        <fieldset disabled={f.disabled} className="space-y-4">
          <CodeField
            email={email}
            purpose="register"
            value={code}
            onChange={(value) => {
              setCode(value);
              f.setFields({});
              if (value.length === 6 && value !== code) void createAccount(value);
            }}
            error={f.show(f.fields.code)}
            onError={f.setError}
            onSent={() => f.setFields({})}
            onInvalidEmail={() => goTo(false)}
            onSendingChange={(sending) => {
              setCodeSending(sending);
              attempts.onBusyChange(sending);
            }}
          />
        </fieldset>
        {f.error && <ErrorBox>{f.show(f.error)}</ErrorBox>}
        <PrimaryButton busy={f.busy} busyLabel={t('auth.creatingAccount')} disabled={f.disabled || codeSending}>
          {t('auth.finishSignUp')}
        </PrimaryButton>
        <div className="flex flex-wrap justify-between gap-2 text-sm text-[#46435C]">
          <button type="button" className={linkButtonClass} disabled={f.disabled} onClick={() => goTo(false)}>
            {t('auth.changeEmail')}
          </button>
          <span>
            {t('auth.haveAccount')}{' '}
            <button type="button" className={linkButtonClass} disabled={f.disabled} onClick={() => onSwitch('login', email)}>
              {t('auth.signIn')}
            </button>
          </span>
        </div>
      </form>
    );
  }

  return (
    <form key="details" ref={f.formRef} onSubmit={submit} className="space-y-4" {...formProps}>
      <fieldset disabled={f.disabled} className="space-y-4">
        <TextField
          label={t('auth.emailLabel')}
          type="email"
          name="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            f.setError(null);
            f.setFields((x) => ({ ...x, email: undefined }));
          }}
          error={f.show(f.fields.email)}
        />
        <TextField
          label={t('auth.passwordLabel')}
          type="password"
          name="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            f.setFields((x) => ({ ...x, password: undefined }));
          }}
          error={f.show(f.fields.password)}
          hint={t('auth.passwordHint')}
        />
        <PlanChoice value={plan} onChange={onPlanChange} />
      </fieldset>
      {f.error && <ErrorBox>{f.show(f.error)}</ErrorBox>}
      <PrimaryButton busy={f.busy} busyLabel={t('login.sending')} disabled={f.disabled}>
        {t(plan.code === 'business' ? 'auth.signUpPay' : 'auth.signUpTrial')}
      </PrimaryButton>
      {plan.code === 'business' && <p className="text-xs text-center text-[#6B6882]">{t('auth.signUpPayHint')}</p>}
      <p className="text-sm text-center text-[#46435C]">
        {t('auth.haveAccount')}{' '}
        <button type="button" className={linkButtonClass} disabled={f.disabled} onClick={() => onSwitch('login', email)}>
          {t('auth.signIn')}
        </button>
      </p>
    </form>
  );
}

/** Reset the password with an email code (contract §4.1 items 6 and 7). */
export function ResetPasswordForm({ attempts, onDone, onSwitch, initialEmail }: {
  attempts: Attempts;
  onDone: (email: string) => void;
  onSwitch: (mode: Mode, email: string) => void;
  initialEmail?: string;
}) {
  const f = useFormState(attempts);
  const { t } = f;
  const [email, setEmail] = useState(initialEmail || '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [codeSending, setCodeSending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.disabled || codeSending) return;
    f.setError(null);
    const pw = passwordProblem(password);
    if (f.invalid({
      ...(isValidEmail(email) ? {} : { email: { key: 'auth.error.emailInvalid' } }),
      ...(/^\d{6}$/.test(code) ? {} : { code: { key: 'auth.error.codeRequired' } }),
      ...(pw ? { password: { key: pw } } : password !== confirm ? { confirm: { key: 'auth.error.passwordMismatch' } } : {}),
    }, ['email', 'code', 'password', 'confirm'])) return;
    const id = attempts.start();
    f.setBusy(true);
    try {
      await apiClient.resetPassword(email.trim(), code, password);
      if (attempts.isCurrent(id)) onDone(email.trim());
    } catch (err) {
      if (!attempts.isCurrent(id)) return;
      const message = authErrorMsg(err, 'reset');
      if (CODE_FIELD_ERRORS.has(String(authErrorCode(err)))) f.invalid({ code: message }, ['code']);
      else f.setError(message);
    } finally {
      f.endBusy();
    }
  };

  return (
    <form ref={f.formRef} onSubmit={submit} className="space-y-4" {...formProps}>
      <fieldset disabled={f.disabled} className="space-y-4">
        <TextField
          label={t('auth.emailLabel')}
          type="email"
          name="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setCode('');
            f.setError(null);
            f.setFields((x) => ({ ...x, email: undefined, code: undefined }));
          }}
          error={f.show(f.fields.email)}
        />
        <CodeField
          email={email}
          purpose="reset_password"
          value={code}
          onChange={setCode}
          error={f.show(f.fields.code)}
          onError={f.setError}
          onSent={() => f.setFields((x) => ({ ...x, code: undefined }))}
          onInvalidEmail={() => f.invalid({ ...f.fields, email: { key: 'auth.error.emailInvalid' } }, ['email'])}
          onSendingChange={(sending) => {
            setCodeSending(sending);
            attempts.onBusyChange(sending);
          }}
        />
        <TextField
          label={t('auth.newPasswordLabel')}
          type="password"
          name="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={f.show(f.fields.password)}
          hint={t('auth.passwordHint')}
        />
        <TextField
          label={t('auth.confirmPasswordLabel')}
          type="password"
          name="confirm-password"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={f.show(f.fields.confirm)}
        />
      </fieldset>
      {f.error && <ErrorBox>{f.show(f.error)}</ErrorBox>}
      <PrimaryButton busy={f.busy} busyLabel={t('auth.resetting')} disabled={f.disabled || codeSending}>
        {t('auth.resetPassword')}
      </PrimaryButton>
      <p className="text-sm text-center">
        <button type="button" className={linkButtonClass} disabled={f.disabled} onClick={() => onSwitch('login', email)}>
          {t('auth.backToSignIn')}
        </button>
      </p>
    </form>
  );
}

/**
 * A new account for a Google address Google cannot vouch for needs a register code for that
 * address (GOOGLE_EMAIL_CODE_REQUIRED, contract §4.1 item 8).
 */
export function GoogleEmailCodeForm({ attempts, idToken, email, onSignedIn, onCancel, onRestart }: FormProps & {
  idToken: string;
  email: string;
  onCancel: () => void;
  /** The ID token is no longer accepted: start Google sign-in again. */
  onRestart: (message: Msg) => void;
}) {
  const f = useFormState(attempts);
  const { t } = f;
  const { i18n } = useI18n();
  const [code, setCode] = useState('');
  const [codeSending, setCodeSending] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.disabled || codeSending) return;
    f.setError(null);
    if (f.invalid(/^\d{6}$/.test(code) ? {} : { code: { key: 'auth.error.codeRequired' } }, ['code'])) return;
    const id = attempts.start();
    f.setBusy(true);
    try {
      const result = await apiClient.loginWithGoogle({ idToken, emailCode: code, locale: apiLocale(i18n.language) });
      if (attempts.isCurrent(id)) await onSignedIn(result);
    } catch (err) {
      if (!attempts.isCurrent(id)) return;
      if (authErrorCode(err) === 'GOOGLE_TOKEN_INVALID') {
        onRestart({ key: 'auth.googleRetry' });
        return;
      }
      const message = authErrorMsg(err, 'google');
      if (CODE_FIELD_ERRORS.has(String(authErrorCode(err)))) f.invalid({ code: message }, ['code']);
      else f.setError(message);
    } finally {
      f.endBusy();
    }
  };

  return (
    <form ref={f.formRef} onSubmit={submit} className="space-y-4" {...formProps}>
      <p className="text-sm text-[#46435C] [overflow-wrap:anywhere]">{t('auth.googleVerifyBody', { email })}</p>
      <fieldset disabled={f.disabled} className="space-y-4">
        <CodeField
          email={email}
          purpose="register"
          value={code}
          onChange={setCode}
          error={f.show(f.fields.code)}
          onError={f.setError}
          onSent={() => f.setFields({})}
          onInvalidEmail={() => f.setError({ key: 'auth.error.GOOGLE_TOKEN_INVALID' })}
          onSendingChange={(sending) => {
            setCodeSending(sending);
            attempts.onBusyChange(sending);
          }}
        />
      </fieldset>
      {f.error && <ErrorBox>{f.show(f.error)}</ErrorBox>}
      <PrimaryButton busy={f.busy} busyLabel={t('auth.signingIn')} disabled={f.disabled || codeSending}>
        {t('auth.googleVerifySubmit')}
      </PrimaryButton>
      <p className="text-sm text-center">
        <button type="button" className={linkButtonClass} disabled={f.disabled} onClick={onCancel}>
          {t('auth.backToSignIn')}
        </button>
      </p>
    </form>
  );
}
