import React, { useEffect, useRef, useState } from 'react';
import { X, Sparkles, Loader2, AlertCircle, Info } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { GoogleAccountMismatchError, authService } from '../../services/authService';
import { billingService } from '../../services/billingService';
import {
  EMAIL_VERIFICATION_REQUIRED,
  EMAIL_VERIFICATION_REQUIRED_EVENT,
  isPaywallErrorCode,
} from '../../services/apiClient';
import whatsappService from '../../services/whatsapp';
import {
  GoogleSignInError,
  cancelGoogleCredentialRequest,
  checkGoogleSignInAvailable,
  isGoogleSignInAvailable,
  requestGoogleCredential,
} from '../../services/auth/googleSignIn';
import { isDesktopPanelRuntime } from '../../utils/desktopPanelBridge';
import { emailFromIdToken } from '../../services/auth/googleOAuth';
import { CODE_FIELD_ERRORS, authErrorCode, authErrorMessage, retryAfterSeconds } from './authErrors';

const INPUT_CLASS =
  'w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100 focus:border-[#5B3BEA] focus:outline-none focus:ring-2 focus:ring-[#5B3BEA]/20';
const LABEL_CLASS = 'block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_PATTERN = /^\d{6}$/;

// Resend deadlines per address (the server's cooldown is per email across purposes).
const resendDeadlines = new Map();
const emailKey = (value) => value.trim().toLowerCase();

// The panel language goes to the server as is (en, zh, es, pt); emails fall back to English there.
const apiLocale = (language) => String(language || 'en');

const FOCUSABLE_QUERY = 'button, input, [href], [tabindex]';
// Elements Tab can reach: not disabled (also through a disabled fieldset) and not tabindex=-1.
const tabbable = (root) => [...root.querySelectorAll(FOCUSABLE_QUERY)].filter(
  (el) => !el.matches(':disabled') && el.getAttribute('tabindex') !== '-1',
);

const googleErrorKey = (reason) => ({
  not_configured: 'authErrorGoogleNotConfigured',
  timeout: 'authErrorGoogleTimeout',
  in_progress: 'authErrorGoogleInProgress',
}[reason] || 'authErrorGoogleFailed');

const CHECKOUT_DIALOG_EVENTS = [
  EMAIL_VERIFICATION_REQUIRED_EVENT,
  'billing:paywall-required',
  'billing:open-account-email',
];

const isCheckoutHandledByAnotherDialog = (error) =>
  error?.code === EMAIL_VERIFICATION_REQUIRED ||
  ((error?.status === 402 || error?.status === 429) && isPaywallErrorCode(error?.code));

// Email field + "Send code" with the resend countdown (contract §4.1 item 6).
const CodeInput = ({ id, email, purpose, value, onChange, error, onError, onEmailError, t, locale, emailReadOnly, onSendingChange }) => {
  const [sending, setSendingState] = useState(false);
  const setSending = (next) => {
    setSendingState(next);
    onSendingChange?.(next);
  };
  const [now, setNow] = useState(() => Date.now());
  const [sentTo, setSentTo] = useState(() => new Set());
  const mounted = useRef(true);
  const currentKey = useRef('');
  const key = email ? emailKey(email) : '';
  currentKey.current = key;
  const remaining = key ? Math.max(0, Math.ceil(((resendDeadlines.get(key) || 0) - now) / 1000)) : 0;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onSendingChange?.(false);
    };
  }, []);
  useEffect(() => setNow(Date.now()), [key]);
  useEffect(() => {
    if (remaining <= 0) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), 500);
    return () => clearTimeout(timer);
  }, [remaining, now]);

  const send = async () => {
    const target = (email || '').trim();
    if (!EMAIL_PATTERN.test(target)) {
      if (emailReadOnly) onError(t('authGoogleEmailRequired'));
      else onEmailError(t('authErrorEmailInvalid'));
      return;
    }
    const targetKey = emailKey(target);
    setSending(true);
    onError('');
    try {
      const result = await authService.sendEmailCode({ email: target, purpose, locale });
      resendDeadlines.set(targetKey, Date.now() + Math.ceil(result.resendAfterSeconds) * 1000);
      if (mounted.current) setSentTo((previous) => new Set(previous).add(targetKey));
    } catch (error) {
      const wait = authErrorCode(error) === 'RESEND_COOLDOWN' ? retryAfterSeconds(error) : undefined;
      if (wait) resendDeadlines.set(targetKey, Date.now() + wait * 1000);
      if (mounted.current && currentKey.current === targetKey) {
        const message = authErrorMessage(t, error, 'sendCode');
        if (!emailReadOnly && authErrorCode(error) === 'EMAIL_TOO_LONG') onEmailError(message);
        else onError(message);
      }
    } finally {
      if (mounted.current) {
        setNow(Date.now());
        setSending(false);
      }
    }
  };

  const helpId = `${id}-help`;
  return (
    <div>
      <label htmlFor={id} className={LABEL_CLASS}>
        {t('authCodeLabel')}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          value={value}
          onChange={(event) => onChange(event.target.value.replace(/\s+/g, '').slice(0, 6))}
          placeholder="123456"
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={helpId}
          className={INPUT_CLASS}
        />
        <button
          type="button"
          onClick={send}
          disabled={sending || remaining > 0}
          aria-label={sending ? t('authCodeSend') : undefined}
          className="flex-shrink-0 rounded-lg border border-[#5B3BEA] px-3 py-2 text-xs font-semibold text-[#5B3BEA] hover:bg-[#F3F0FF] disabled:opacity-60 dark:text-[#B9A8FF] dark:hover:bg-gray-700"
        >
          {sending ? (
            <Loader2 size={14} className="animate-spin" />
          ) : remaining > 0 ? (
            t('authCodeResendIn', { seconds: remaining })
          ) : sentTo.has(key) ? (
            t('authCodeResend')
          ) : (
            t('authCodeSend')
          )}
        </button>
      </div>
      <p id={helpId} aria-live="polite" className={`mt-1 text-[11px] ${error ? 'text-[#B42318] dark:text-red-300' : 'text-gray-500 dark:text-gray-400'}`}>
        {error || (sentTo.has(key) ? t('authCodeSentHint') : t('authCodeHint'))}
      </p>
    </div>
  );
};

const AuthModal = () => {
  const { t, currentLanguage } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  // 'login' | 'register' | 'reset' | 'googleVerify'
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [fieldError, setFieldError] = useState(null);
  const [displayName, setDisplayName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [pendingUpgrade, setPendingUpgrade] = useState(null);
  // Message from the opener: { text } or { key, params } (translated when shown).
  const [notice, setNotice] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [finishStep, setFinishStep] = useState(null);
  const finishing = finishStep !== null;
  const [bindingRetry, setBindingRetry] = useState(null);
  const bindingRef = useRef(false);
  const errorFocusRef = useRef(null);
  // A verification code is being (re)sent; submitting waits for it. Owned by CodeInput, which
  // clears it when the send finishes or the field unmounts.
  const [codeSending, setCodeSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  // Translation key of the success message (shown in the current language).
  const [successMsg, setSuccessMsg] = useState('');
  // Google sign-in that needs an email code: the ID token (extension) or the desktop flag.
  const [googlePending, setGooglePending] = useState(null);
  // Each open, sign-in or close takes a number; a reply for an older number is ignored.
  const attemptRef = useRef(0);
  const dialogRef = useRef(null);
  const returnFocusRef = useRef(null);
  // Whether a Google window is open (read by close(), which also runs from the Escape handler).
  const googleBusyRef = useRef(false);
  googleBusyRef.current = googleBusy;
  const locale = apiLocale(currentLanguage);
  const desktopRuntime = isDesktopPanelRuntime();
  const [desktopGoogleAvailable, setDesktopGoogleAvailable] = useState(false);

  useEffect(() => {
    if (!isOpen || !desktopRuntime) {
      setDesktopGoogleAvailable(false);
      return undefined;
    }
    const controller = new AbortController();
    setDesktopGoogleAvailable(false);
    checkGoogleSignInAvailable({ signal: controller.signal }).then((available) => {
      if (!controller.signal.aborted) setDesktopGoogleAvailable(available);
    });
    return () => controller.abort();
  }, [isOpen, desktopRuntime]);

  useEffect(() => () => {
    if (googleBusyRef.current) cancelGoogleCredentialRequest();
  }, []);

  const googleAvailable = desktopRuntime ? desktopGoogleAvailable : isGoogleSignInAvailable();

  const resetCredentials = () => {
    setPassword('');
    setCode('');
    setConfirmPassword('');
    setGooglePending(null);
  };

  const resetFields = () => {
    resetCredentials();
    setCodeError('');
    setFieldError(null);
    setBindingRetry(null);
    setFinishStep(null);
    errorFocusRef.current = null;
    setErrorMsg('');
    setSuccessMsg('');
  };

  // A code belongs to the address it was sent to.
  const changeEmail = (value) => {
    setEmail(value);
    clearFieldError('email');
    setCode('');
    setCodeError('');
  };

  const switchMode = (next) => {
    attemptRef.current += 1;
    setMode(next);
    resetFields();
  };

  useEffect(() => {
    const handleOpen = (event) => {
      if (bindingRef.current) return;
      const detail = event?.detail || {};
      // Opening again replaces any sign-in still waiting for the browser.
      if (googleBusyRef.current) cancelGoogleCredentialRequest();
      attemptRef.current += 1;
      setMode(detail.mode === 'register' ? 'register' : 'login');
      setPendingUpgrade(detail.pendingUpgrade || null);
      if (typeof detail.noticeKey === 'string') {
        setNotice({ key: detail.noticeKey, params: detail.noticeParams || {} });
      } else {
        setNotice(typeof detail.notice === 'string' && detail.notice ? { text: detail.notice } : null);
      }
      setSubmitting(false);
      googleBusyRef.current = false;
      setGoogleBusy(false);
      resetFields();
      // Remember where focus was before the dialog first opened (not a field inside it).
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      if (active instanceof HTMLElement && active !== document.body && !dialogRef.current?.contains(active)) {
        returnFocusRef.current = active;
      }
      setIsOpen(true);
    };

    window.addEventListener('billing:open-auth', handleOpen);
    return () => window.removeEventListener('billing:open-auth', handleOpen);
  }, []);

  const close = () => {
    attemptRef.current += 1;
    if (googleBusyRef.current) cancelGoogleCredentialRequest();
    setSubmitting(false);
    googleBusyRef.current = false;
    setGoogleBusy(false);
    resetFields();
    setIsOpen(false);
    window.dispatchEvent(new Event('auth:dialog-dismissed'));
  };

  // Escape closes; Tab stays inside the dialog.
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!bindingRef.current) close();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const items = tabbable(dialogRef.current);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialogRef.current.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialogRef.current.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  // Focus the first field when the dialog opens or its form changes (not when the mode changed
  // with the arrow keys: focus stays on the radio); give focus back on close.
  const keepRadioFocusRef = useRef(false);
  useEffect(() => {
    if (isOpen) {
      if (keepRadioFocusRef.current) {
        keepRadioFocusRef.current = false;
        return undefined;
      }
      const items = dialogRef.current ? tabbable(dialogRef.current) : [];
      const target = items.find((el) => el.tagName === 'INPUT') || items[0];
      target?.focus();
      return undefined;
    }
    const previous = returnFocusRef.current;
    returnFocusRef.current = null;
    if (previous && typeof previous.focus === 'function' && previous.isConnected) previous.focus();
    return undefined;
  }, [isOpen, mode]);

  // Language changes clear messages written in the previous language.
  useEffect(() => {
    setErrorMsg('');
    setCodeError('');
    setFieldError(null);
  }, [currentLanguage]);

  useEffect(() => {
    if (finishing) {
      dialogRef.current?.focus();
    } else if (!submitting && !googleBusy && errorFocusRef.current) {
      dialogRef.current?.querySelector(`#${errorFocusRef.current}`)?.focus();
      errorFocusRef.current = null;
    }
  }, [finishing, submitting, googleBusy, fieldError, codeError]);

  if (!isOpen) return null;

  const resolveActiveWhatsAppUser = async () => {
    let timer = null;
    try {
      const lookupPromise = (async () => {
        const cachedUser = await whatsappService.getCurrentUser(false);
        if (cachedUser?.id) {
          return cachedUser;
        }
        const status = await whatsappService.checkStatus();
        if (status?.ready && status.user?.id) {
          return status.user;
        }
        const user = await whatsappService.getCurrentUser(true);
        return user?.id ? user : null;
      })();
      const timeoutPromise = new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), 2500);
      });
      return await Promise.race([lookupPromise, timeoutPromise]);
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  // After any sign-in: bind the open WhatsApp account, refresh the plan, continue to checkout.
  const completeSignIn = async (isCurrent) => {
    if (!isCurrent()) return;
    // The credentials are installed. Keep this attempt current until seat binding settles.
    bindingRef.current = true;
    setFinishStep('binding');
    const installedGeneration = authService.getSessionGeneration();
    const sessionCurrent = (generation) => isCurrent() && authService.getSessionGeneration() === generation;
    try {
      const activeWaUser = await resolveActiveWhatsAppUser();
      if (!sessionCurrent(installedGeneration)) return;
      if (bindingRetry !== null && !activeWaUser?.id) return;
      if (activeWaUser?.id) {
        try {
          await authService.bindWhatsApp(activeWaUser, currentLanguage || 'en', {
            isCurrent: () => sessionCurrent(installedGeneration),
          });
        } catch (bindErr) {
          if (!sessionCurrent(installedGeneration)) return;
          if (bindErr?.code === 'SEAT_LIMIT_REACHED') {
            close();
          } else {
            setBindingRetry(installedGeneration);
            resetCredentials();
          }
          return;
        }
      }
    } finally {
      bindingRef.current = false;
      setFinishStep(null);
    }

    // A slow plan refresh must not lock the dialog. A dismissal or a new
    // sign-in invalidates this attempt, including any pending checkout.
    const generation = authService.getSessionGeneration();
    setFinishStep('subscription');
    try {
      await billingService.getSubscription().catch(() => null);
    } finally {
      if (isCurrent()) setFinishStep(null);
    }
    if (!sessionCurrent(generation)) return;
    const upgrade = pendingUpgrade;
    setPendingUpgrade(null);
    setIsOpen(false);
    resetFields();

    const checkoutCurrent = () => sessionCurrent(generation) && authService.isAuthenticated();
    let reopenUpgrade = null;
    if (upgrade?.planCode) {
      const interval = upgrade.interval === 'year' ? 'year' : 'month';
      let anotherDialogOpened = false;
      const markAnotherDialog = () => { anotherDialogOpened = true; };
      for (const name of CHECKOUT_DIALOG_EVENTS) window.addEventListener(name, markAnotherDialog);
      try {
        const checkoutUrl = await billingService.createCheckoutSession({
          planCode: upgrade.planCode,
          interval,
        });
        if (checkoutCurrent()) billingService.openExternalUrl(checkoutUrl);
      } catch (error) {
        if (checkoutCurrent() && !anotherDialogOpened && !isCheckoutHandledByAnotherDialog(error)) {
          reopenUpgrade = { checkoutFailed: true, interval };
        }
      } finally {
        for (const name of CHECKOUT_DIALOG_EVENTS) window.removeEventListener(name, markAnotherDialog);
      }
    }

    // The dialog is closed: whoever waited for this sign-in (e.g. a CSV send) may continue,
    // unless the user signed out or another sign-in started meanwhile.
    if (checkoutCurrent()) {
      window.dispatchEvent(new CustomEvent('auth:dialog-signed-in'));
      if (reopenUpgrade && checkoutCurrent()) {
        window.dispatchEvent(new CustomEvent('billing:open-upgrade', { detail: reopenUpgrade }));
      }
    }
  };

  const retryBinding = async () => {
    if (bindingRef.current) return;
    if (authService.getSessionGeneration() !== bindingRetry) {
      close();
      return;
    }
    await completeSignIn(beginAttempt()).catch((error) => showError(error, 'login'));
  };

  const beginAttempt = () => {
    attemptRef.current += 1;
    const attempt = attemptRef.current;
    return () => attempt === attemptRef.current;
  };

  const showError = (error, operation) => {
    const message = authErrorMessage(t, error, operation);
    const errorCode = authErrorCode(error);
    if (CODE_FIELD_ERRORS.has(errorCode) && mode !== 'login') {
      showFieldError('code', message);
    } else if (errorCode === 'EMAIL_TOO_LONG' &&
        (operation !== 'google' || (mode === 'googleVerify' && !googlePending?.credential))) {
      showFieldError('email', message);
    } else if (errorCode === 'PASSWORD_TOO_LONG' && operation !== 'google') {
      showFieldError('password', message);
    } else {
      setErrorMsg(message);
    }
  };

  const fieldId = (field) => `wapro-auth-${mode === 'googleVerify' ? 'google-' : ''}${field}`;
  const showFieldError = (field, message) => {
    errorFocusRef.current = fieldId(field);
    if (field === 'code') setCodeError(message);
    else setFieldError({ field, message });
  };
  const clearFieldError = (field) => setFieldError((previous) => previous?.field === field ? null : previous);
  const fieldErrorProps = (field) => fieldError?.field === field ? {
    'aria-invalid': true,
    'aria-describedby': `${fieldId(field)}-error`,
  } : {};
  const fieldErrorText = (field) => fieldError?.field === field && (
    <p id={`${fieldId(field)}-error`} role="alert" className="mt-1 text-[11px] text-[#B42318] dark:text-red-300">
      {fieldError.message}
    </p>
  );
  const changeCode = (value) => {
    setCode(value);
    setCodeError('');
  };

  const validateForm = () => {
    if (!EMAIL_PATTERN.test(email.trim())) return ['email', 'authErrorEmailInvalid'];
    if (mode === 'login') {
      if (!password) return ['password', 'authPasswordRequired'];
    } else {
      if (!CODE_PATTERN.test(code)) return ['code', 'authCodeInvalidFormat'];
      if ([...password].length < 8) return ['password', 'billingAuthPasswordHint'];
      if (new TextEncoder().encode(password).length > 72) return ['password', 'authErrorPasswordTooLong'];
    }
    if (mode === 'reset' && password !== confirmPassword) return ['password-confirm', 'authPasswordMismatch'];
    return null;
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    // A new code is on its way: the one typed may be about to stop working.
    if (codeSending) return;
    setErrorMsg('');
    setCodeError('');
    setFieldError(null);
    setSuccessMsg('');
    const invalid = validateForm();
    if (invalid) {
      showFieldError(invalid[0], t(invalid[1]));
      return;
    }
    const isCurrent = beginAttempt();
    setSubmitting(true);

    try {
      if (mode === 'reset') {
        await authService.resetPassword({ email: email.trim(), code, newPassword: password });
        if (!isCurrent()) return;
        setMode('login');
        setPassword('');
        resetFields();
        setSuccessMsg('authResetDone');
        return;
      }
      if (mode === 'register') {
        await authService.register({
          email: email.trim(),
          password,
          displayName: displayName.trim() || undefined,
          workspaceName: workspaceName.trim() || undefined,
          locale,
          code,
        }, { isCurrent });
      } else {
        await authService.login({
          email: email.trim(),
          password,
        }, { isCurrent });
      }
      await completeSignIn(isCurrent);
    } catch (err) {
      if (isCurrent()) showError(err, mode === 'register' ? 'register' : mode === 'reset' ? 'reset' : 'login');
    } finally {
      if (isCurrent()) setSubmitting(false);
    }
  };

  // Google: get a credential (ID token or desktop code), then sign in. When the server asks for an
  // email code, keep the credential (ID token) or ask for the email (desktop) and verify.
  // expectEmail (desktop, after the email check): the new Google authorization must be that account.
  const signInWithGoogle = async (credential, emailCode, isCurrent, expectEmail) => {
    const extras = {
      emailCode: emailCode || undefined,
      workspaceName: workspaceName.trim() || undefined,
      locale,
    };
    if (credential.kind === 'idToken') {
      await authService.googleSignIn({ idToken: credential.idToken, ...extras }, { isCurrent });
    } else {
      await authService.googleExchange({
        code: credential.code,
        codeVerifier: credential.codeVerifier,
        redirectUri: credential.redirectUri,
        ...extras,
      }, { isCurrent, expectEmail });
    }
    await completeSignIn(isCurrent);
  };

  // Verifies the email for a Google sign-in that needs a code, then signs in again: with the kept
  // ID token (extension), or after a new Google authorization (desktop: codes are single-use).
  const handleGoogleVerify = async (emailCode) => {
    if (googleBusyRef.current) return;
    setErrorMsg('');
    setCodeError('');
    const isCurrent = beginAttempt();
    googleBusyRef.current = true;
    setGoogleBusy(true);
    try {
      const verifiedEmail = email.trim();
      const credential = googlePending?.credential || (await requestGoogleCredential({ loginHint: verifiedEmail }));
      if (!isCurrent()) return;
      await signInWithGoogle(credential, emailCode, isCurrent, googlePending?.credential ? undefined : verifiedEmail);
    } catch (err) {
      if (!isCurrent()) return;
      if (err instanceof GoogleSignInError) {
        if (err.reason !== 'cancelled') setErrorMsg(t(googleErrorKey(err.reason)));
        return;
      }
      if (err instanceof GoogleAccountMismatchError) {
        setErrorMsg(t('authErrorGoogleAccountMismatch', { email: email.trim() }));
        return;
      }
      if (authErrorCode(err) === 'GOOGLE_TOKEN_INVALID' && googlePending?.credential) {
        // The kept Google credential is no longer accepted: start Google again.
        setGooglePending(null);
        setMode('login');
        setErrorMsg(t('authGoogleRetry'));
        return;
      }
      showError(err, 'google');
    } finally {
      if (isCurrent()) {
        googleBusyRef.current = false;
        setGoogleBusy(false);
      }
    }
  };

  // "Continue with Google".
  const startGoogle = async () => {
    if (googleBusyRef.current) return;
    const isCurrent = beginAttempt();
    setErrorMsg('');
    setFieldError(null);
    setSuccessMsg('');
    googleBusyRef.current = true;
    setGoogleBusy(true);
    let credential;
    try {
      credential = await requestGoogleCredential();
      if (!isCurrent()) return;
      await signInWithGoogle(credential, undefined, isCurrent);
    } catch (err) {
      if (!isCurrent()) return;
      if (authErrorCode(err) === 'GOOGLE_EMAIL_CODE_REQUIRED') {
        // Extension: the ID token is reused with the code. Desktop: authorization codes are
        // single-use, so a new Google authorization runs after the email is verified.
        const pending = credential?.kind === 'idToken' ? { credential } : { credential: null };
        setGooglePending(pending);
        setMode('googleVerify');
        setCode('');
        setCodeError('');
        changeEmail(credential?.kind === 'idToken' ? emailFromIdToken(credential.idToken) : '');
        return;
      }
      if (err instanceof GoogleSignInError) {
        if (err.reason !== 'cancelled') setErrorMsg(t(googleErrorKey(err.reason)));
        return;
      }
      showError(err, 'google');
    } finally {
      if (isCurrent()) {
        googleBusyRef.current = false;
        setGoogleBusy(false);
      }
    }
  };

  const submitGoogleVerify = async (event) => {
    event.preventDefault();
    if (codeSending) return;
    setErrorMsg('');
    setFieldError(null);
    setCodeError('');
    // Desktop: the second Google authorization must match this address, so it is required.
    if (!googlePending?.credential && !EMAIL_PATTERN.test(email.trim())) {
      showFieldError('email', t('authErrorEmailInvalid'));
      return;
    }
    if (!CODE_PATTERN.test(code)) {
      showFieldError('code', t('authCodeInvalidFormat'));
      return;
    }
    await handleGoogleVerify(code);
  };

  const busy = submitting || googleBusy || finishing;
  const isDesktopGoogleVerify = mode === 'googleVerify' && !googlePending?.credential;

  const tabs = [
    { id: 'login', label: t('billingAuthSignInTab') },
    { id: 'register', label: t('billingAuthRegisterTab') },
  ];

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wapro-auth-modal-title"
    >
      <div ref={dialogRef} tabIndex={-1} className="w-full max-w-md max-h-full overflow-y-auto rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 dark:border-gray-700 bg-[#FAF9FF] dark:bg-gray-800/80">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#5B3BEA] text-white flex items-center justify-center">
              <Sparkles size={16} />
            </div>
            <div>
              <h2 id="wapro-auth-modal-title" className="text-base font-semibold text-[#16132B] dark:text-gray-100">
                {mode === 'reset' ? t('authResetTitle') : mode === 'googleVerify' ? t('authGoogleVerifyTitle') : t('authModalTitle')}
              </h2>
              {(mode === 'login' || mode === 'register') && (
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {t('billingAuthSubtitle')}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => { if (!bindingRef.current) close(); }}
            disabled={finishStep === 'binding'}
            aria-label={t('close')}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            <X size={18} />
          </button>
        </div>

        {finishing && (
          <div className="p-6">
            <p role="status" className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
              <Loader2 size={16} className="animate-spin" />
              {t('authFinishingSignIn')}
            </p>
          </div>
        )}
        {!finishing && bindingRetry !== null && (
          <div className="p-6">
              <p role="alert" className="mb-3 text-sm text-[#B42318] dark:text-red-300">{t('authWhatsAppBindingFailed')}</p>
              <button type="button" autoFocus onClick={retryBinding} className="btn-primary w-full">
                {t('authWhatsAppBindingRetry')}
              </button>
          </div>
        )}
        {!finishing && bindingRetry === null && (
        <div className="p-6">
          {(mode === 'login' || mode === 'register') && (
            <div
              role="radiogroup"
              aria-label={t('authModeLabel')}
              className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F3F0FF] dark:bg-gray-900 mb-5"
            >
              {tabs.map((tab, index) => {
                const selected = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={selected ? 0 : -1}
                    disabled={busy}
                    onClick={() => switchMode(tab.id)}
                    onKeyDown={(event) => {
                      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
                      event.preventDefault();
                      const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
                      const next = tabs[(index + step + tabs.length) % tabs.length];
                      keepRadioFocusRef.current = true;
                      switchMode(next.id);
                      event.currentTarget.parentElement?.querySelectorAll('[role="radio"]')[tabs.indexOf(next)]?.focus();
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors ${
                      selected
                        ? 'bg-[#5B3BEA] text-white shadow-sm'
                        : 'text-[#4A2BC9] dark:text-[#B9A8FF] hover:bg-white/60 dark:hover:bg-gray-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}

          {notice && mode !== 'googleVerify' && (
            <div className="mb-4 flex items-start gap-2 rounded-lg border border-[#D9D0FF] bg-[#F7F5FF] px-3 py-2.5 text-xs text-[#4A2BC9] dark:border-gray-600 dark:bg-gray-900 dark:text-[#B9A8FF]">
              <Info size={15} className="mt-0.5 flex-shrink-0" />
              <span>{notice.key ? t(notice.key, notice.params) : notice.text}</span>
            </div>
          )}

          {successMsg && (
            <div role="status" className="mb-4 rounded-lg border border-[#D9D0FF] bg-[#F7F5FF] px-3 py-2.5 text-xs text-[#4A2BC9] dark:border-gray-600 dark:bg-gray-900 dark:text-[#B9A8FF]">
              {t(successMsg)}
            </div>
          )}

          {errorMsg && (
            <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-3 py-2.5 text-xs text-[#B42318] dark:text-red-300">
              <AlertCircle size={15} className="mt-0.5 flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {mode === 'googleVerify' ? (
            <form onSubmit={submitGoogleVerify} noValidate>
              <fieldset disabled={busy} className="space-y-3.5">
              <p className="text-xs text-gray-600 dark:text-gray-300">
                {isDesktopGoogleVerify ? t('authGoogleVerifyDesktopBody') : t('authGoogleVerifyBody', { email })}
              </p>
              {isDesktopGoogleVerify && (
                <div>
                  <label htmlFor="wapro-auth-google-email" className={LABEL_CLASS}>
                    {t('authGoogleEmailLabel')}
                  </label>
                  <input
                    id="wapro-auth-google-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => changeEmail(e.target.value)}
                    placeholder="you@gmail.com"
                    {...fieldErrorProps('email')}
                    className={INPUT_CLASS}
                  />
                  {fieldErrorText('email')}
                </div>
              )}
              <CodeInput
                id="wapro-auth-google-code"
                email={email}
                purpose="register"
                value={code}
                onChange={changeCode}
                error={codeError}
                onError={setCodeError}
                onEmailError={(message) => showFieldError('email', message)}
                t={t}
                locale={locale}
                onSendingChange={setCodeSending}
                emailReadOnly={!isDesktopGoogleVerify}
              />
              <button
                type="submit"
                disabled={busy || codeSending}
                className="w-full mt-2 inline-flex items-center justify-center gap-2 rounded-xl bg-[#5B3BEA] hover:bg-[#4A2BC9] disabled:opacity-60 px-4 py-2.5 text-sm font-semibold text-white transition-colors"
              >
                {busy && <Loader2 size={16} className="animate-spin" />}
                <span>{isDesktopGoogleVerify ? t('authGoogleVerifyDesktopSubmit') : t('authGoogleVerifySubmit')}</span>
              </button>
              <button type="button" disabled={busy} onClick={() => switchMode('login')} className="w-full text-xs text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]">
                {t('authBackToSignIn')}
              </button>
              </fieldset>
            </form>
          ) : (
            <>
              {googleAvailable && mode !== 'reset' && (
                <>
                  <button
                    type="button"
                    onClick={startGoogle}
                    disabled={busy}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-60 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-700"
                  >
                    {googleBusy ? <Loader2 size={16} className="animate-spin" /> : <GoogleMark />}
                    <span>{googleBusy ? t('authGoogleWaiting') : t('authGoogleContinue')}</span>
                  </button>
                  <div className="my-4 flex items-center gap-3 text-[11px] uppercase text-gray-400">
                    <span className="h-px flex-1 bg-gray-200 dark:bg-gray-700" />
                    {t('authOr')}
                    <span className="h-px flex-1 bg-gray-200 dark:bg-gray-700" />
                  </div>
                </>
              )}

              <form onSubmit={handleSubmit} noValidate>
                <fieldset disabled={busy} className="space-y-3.5">
                {mode === 'register' && (
                  <>
                    <div>
                      <label htmlFor="wapro-auth-name" className={LABEL_CLASS}>
                        {t('billingAuthDisplayNameLabel')}
                      </label>
                      <input
                        id="wapro-auth-name"
                        type="text"
                        autoComplete="name"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Alex Rivera"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label htmlFor="wapro-auth-workspace" className={LABEL_CLASS}>
                        {t('billingAuthWorkspaceNameLabel')}
                      </label>
                      <input
                        id="wapro-auth-workspace"
                        type="text"
                        autoComplete="organization"
                        value={workspaceName}
                        onChange={(e) => setWorkspaceName(e.target.value)}
                        placeholder="Acme Sales"
                        className={INPUT_CLASS}
                      />
                    </div>
                  </>
                )}

                <div>
                  <label htmlFor="wapro-auth-email" className={LABEL_CLASS}>
                    {t('billingAuthEmailLabel')}
                  </label>
                  <input
                    id="wapro-auth-email"
                    type="email"
                    autoComplete={mode === 'login' ? 'username' : 'email'}
                    required
                    value={email}
                    onChange={(e) => changeEmail(e.target.value)}
                    placeholder="you@company.com"
                    {...fieldErrorProps('email')}
                    className={INPUT_CLASS}
                  />
                  {fieldErrorText('email')}
                </div>

                {(mode === 'register' || mode === 'reset') && (
                  <CodeInput
                    id="wapro-auth-code"
                    email={email}
                    purpose={mode === 'reset' ? 'reset_password' : 'register'}
                    value={code}
                    onChange={changeCode}
                    error={codeError}
                    onError={setCodeError}
                    onEmailError={(message) => showFieldError('email', message)}
                    t={t}
                    locale={locale}
                    onSendingChange={setCodeSending}
                  />
                )}

                <div>
                  <label htmlFor="wapro-auth-password" className={LABEL_CLASS}>
                    {mode === 'reset' ? t('authNewPasswordLabel') : t('billingAuthPasswordLabel')}
                  </label>
                  <input
                    id="wapro-auth-password"
                    type="password"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    required
                    value={password}
                    onChange={(e) => { setPassword(e.target.value); clearFieldError('password'); }}
                    placeholder="••••••••"
                    {...fieldErrorProps('password')}
                    className={INPUT_CLASS}
                  />
                  {fieldErrorText('password')}
                  {mode !== 'login' && fieldError?.field !== 'password' && (
                    <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
                      {t('billingAuthPasswordHint')}
                    </p>
                  )}
                </div>

                {mode === 'reset' && (
                  <div>
                    <label htmlFor="wapro-auth-password-confirm" className={LABEL_CLASS}>
                      {t('authConfirmPasswordLabel')}
                    </label>
                    <input
                      id="wapro-auth-password-confirm"
                      type="password"
                      autoComplete="new-password"
                      required
                      value={confirmPassword}
                      onChange={(e) => { setConfirmPassword(e.target.value); clearFieldError('password-confirm'); }}
                      placeholder="••••••••"
                      {...fieldErrorProps('password-confirm')}
                      className={INPUT_CLASS}
                    />
                    {fieldErrorText('password-confirm')}
                  </div>
                )}

                {mode === 'login' && (
                  <div className="text-right">
                    <button type="button" disabled={busy} onClick={() => switchMode('reset')} className="text-xs text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]">
                      {t('authForgotPassword')}
                    </button>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy || codeSending}
                  className="w-full mt-2 inline-flex items-center justify-center gap-2 rounded-xl bg-[#5B3BEA] hover:bg-[#4A2BC9] disabled:opacity-60 px-4 py-2.5 text-sm font-semibold text-white transition-colors"
                >
                  {submitting && <Loader2 size={16} className="animate-spin" />}
                  <span>
                    {submitting
                      ? t('billingAuthSubmitting')
                      : mode === 'register'
                        ? t('billingAuthRegisterSubmit')
                        : mode === 'reset'
                          ? t('authResetSubmit')
                          : t('billingAuthSignInSubmit')}
                  </span>
                </button>

                {mode === 'reset' && (
                  <button type="button" disabled={busy} onClick={() => switchMode('login')} className="w-full text-xs text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]">
                    {t('authBackToSignIn')}
                  </button>
                )}
                </fieldset>
              </form>
            </>
          )}
        </div>
        )}
      </div>
    </div>
  );
};

// Google "G" mark for the sign-in button.
const GoogleMark = () => (
  <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);

export default AuthModal;
