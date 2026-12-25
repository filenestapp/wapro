import React, { useEffect, useRef, useState } from 'react';
import { X, Sparkles, Loader2, AlertCircle, Info } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { isLeaving } from '../../services/access';
import { readOwner } from '../../services/accountDatabase';
import { switchAccount } from '../../services/accountSwitch';
import { GoogleAccountMismatchError, StaleSignInError, authService } from '../../services/authService';
import { billingService, getCachedSubscriptionSnapshot, hasPaidPlan, isOnTrial, rereadPlan } from '../../services/billingService';
import { openPaymentPage } from './paymentPage';
import { forgetUpgrade, keepUpgrade, takeUpgrade } from './upgradeAfterReload';
import { useConnection } from '../../hooks/useAccess';
import { currentAccount } from '../../services/currentAccount';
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
import { CODE_FIELD_ERRORS, authErrorCode, authErrorMessage, resendWaitLabel } from './authErrors';
import {
  CodeInput, EMAIL_PATTERN, INPUT_CLASS, LABEL_CLASS, SignUpCodeStep, forgetSignUpCode, requestSignUpCode,
} from './emailCode';
import SignUpPlan from './SignUpPlan';
import { NUMBER_KNOWN_EVENT, getOpenNumber } from '../../services/auth/sessionStore';
import { appStartupManager } from '../../services/appStartupManager';
import { bindResult, seatQuestion } from '../../services/auth/seatRefusal';

const CODE_PATTERN = /^\d{6}$/;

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

const AuthModal = () => {
  const { t, currentLanguage } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  // 'login' | 'register' | 'registerCode' (second step of sign-up) | 'reset' | 'googleVerify'
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [fieldError, setFieldError] = useState(null);
  // What to pay for after signing in, chosen before this dialog opened.
  const [pendingUpgrade, setPendingUpgrade] = useState(null);
  // The plan chosen in the sign-up form. Pro starts the trial, Business continues to the payment.
  const [signUpPlan, setSignUpPlan] = useState({ planCode: 'pro', interval: 'month' });
  // How the running sign-in signs up, 'code' or 'google', or null.
  const signingUpRef = useRef(null);
  // Message from the opener: { text } or { key, params } (translated when shown).
  const [notice, setNotice] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [finishStep, setFinishStep] = useState(null);
  const finishing = finishStep !== null;
  const [bindingRetry, setBindingRetry] = useState(null);
  const bindingRef = useRef(false);
  // The sign-in is saved for this WhatsApp number, so signing in waits until it is known.
  const [number, setNumber] = useState(getOpenNumber);
  useEffect(() => {
    const update = () => setNumber(getOpenNumber());
    update();
    window.addEventListener(NUMBER_KNOWN_EVENT, update);
    return () => window.removeEventListener(NUMBER_KNOWN_EVENT, update);
  }, []);
  // Signed in, but the open number would take one more seat: the question, with the session it belongs to.
  const [seatAsked, setSeatAsked] = useState(null);
  const seatAskedRef = useRef(null);
  seatAskedRef.current = seatAsked;
  const seatQuestionRef = useRef(null);
  // Signed in, but the chosen payment page is not needed: { key, params } tells why.
  const [noPayment, setNoPayment] = useState(null);
  const errorFocusRef = useRef(null);
  // A verification code is being (re)sent; submitting waits for it. Owned by CodeInput, which
  // clears it when the send finishes or the field unmounts.
  const [codeSending, setCodeSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [firstAccount, setFirstAccount] = useState(false);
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
    setSeatAsked(null);
    setNoPayment(null);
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

  const dropRefusalNotice = () => setNotice((previous) => (previous?.key === 'authSignInAgain' ? null : previous));

  const switchMode = (next) => {
    attemptRef.current += 1;
    dropRefusalNotice();
    setMode(next);
    resetFields();
  };

  useEffect(() => {
    const handleOpen = (event) => {
      if (bindingRef.current) return;
      const detail = event?.detail || {};
      const asked = seatAskedRef.current;
      // The question stays until it is answered, unless it is asked again or its session is gone.
      if (asked && !detail.seatQuestion && detail.noticeKey !== 'authSignInAgain' && authService.getSessionGeneration() === asked.generation) return;
      // Opening again replaces any sign-in still waiting for the browser.
      if (googleBusyRef.current) cancelGoogleCredentialRequest();
      attemptRef.current += 1;
      setMode(detail.mode === 'register' ? 'register' : 'login');
      setPendingUpgrade(detail.pendingUpgrade || null);
      setSignUpPlan({
        planCode: detail.pendingUpgrade?.planCode === 'business' ? 'business' : 'pro',
        interval: detail.pendingUpgrade?.interval === 'year' ? 'year' : 'month',
      });
      if (typeof detail.noticeKey === 'string') {
        setNotice({ key: detail.noticeKey, params: detail.noticeParams || {} });
      } else {
        setNotice(typeof detail.notice === 'string' && detail.notice ? { text: detail.notice } : null);
      }
      setSubmitting(false);
      googleBusyRef.current = false;
      setGoogleBusy(false);
      resetFields();
      if (detail.seatQuestion) {
        setSeatAsked({ ...detail.seatQuestion, generation: authService.getSessionGeneration() });
      }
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

  // Whether what is in the open database goes to the account that signs in now. Another tab may be faster.
  useEffect(() => {
    if (!isOpen) return undefined;
    let mounted = true;
    const check = () => readOwner().then(owner => { if (mounted) setFirstAccount(!owner); });
    check();
    window.addEventListener('storage', check);
    return () => {
      mounted = false;
      window.removeEventListener('storage', check);
    };
  }, [isOpen]);

  // The payment page could not be opened before the panel was loaded again.
  const connection = useConnection();
  useEffect(() => {
    if (connection !== 'connected') return undefined;
    // After the upgrade dialog is there as well.
    const timer = setTimeout(() => {
      const detail = takeUpgrade(currentAccount());
      if (detail) window.dispatchEvent(new CustomEvent('billing:open-upgrade', { detail }));
    });
    return () => clearTimeout(timer);
  }, [connection]);
  useEffect(() => {
    const onSessionChanged = () => { if (!authService.isAuthenticated()) forgetUpgrade(); };
    window.addEventListener('auth:session-changed', onSessionChanged);
    return () => window.removeEventListener('auth:session-changed', onSessionChanged);
  }, []);

  const close = () => {
    attemptRef.current += 1;
    // Without the dialog nobody would try again. The question can be opened again in the panel.
    appStartupManager.keepConnecting();
    if (googleBusyRef.current) cancelGoogleCredentialRequest();
    setSubmitting(false);
    googleBusyRef.current = false;
    setGoogleBusy(false);
    resetFields();
    setIsOpen(false);
    const signedIn = noPayment && authService.isAuthenticated() && !isLeaving();
    if (isLeaving()) void switchAccount();
    window.dispatchEvent(new Event(signedIn ? 'auth:dialog-signed-in' : 'auth:dialog-dismissed'));
  };

  // The person said no: the account is not used with this number.
  const refuseSeat = () => {
    if (authService.getSessionGeneration() === seatAsked.generation) void appStartupManager.giveUpSignIn({ id: seatAsked.externalId }, currentLanguage);
    close();
  };

  // The question and the retry belong to one sign-in. They end with it, also when another tab ended it.
  const askedFor = seatAsked?.generation ?? bindingRetry;
  useEffect(() => {
    if (askedFor === null) return undefined;
    const onSessionChanged = () => {
      if (!bindingRef.current && authService.getSessionGeneration() !== askedFor) close();
    };
    window.addEventListener('auth:session-changed', onSessionChanged);
    return () => window.removeEventListener('auth:session-changed', onSessionChanged);
  }, [askedFor]);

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
  }, [isOpen, noPayment]);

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

  // Enter must not press a button that nobody has read about yet.
  useEffect(() => {
    if (isOpen && seatAsked && !finishing) seatQuestionRef.current?.focus();
  }, [isOpen, seatAsked, finishing]);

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

  const completeSignIn = async (isCurrent, confirmNewSeat) => {
    let noticeOpen = false;
    try {
      noticeOpen = await connectAndPay(isCurrent, confirmNewSeat);
    } finally {
      // Not before the payment page is open. With a notice, once it is closed.
      if (isLeaving() && !noticeOpen) {
        setIsOpen(false);
        void switchAccount();
      }
    }
  };

  // After any sign-in: bind the open WhatsApp account, refresh the plan, continue to checkout.
  // Returns true when the dialog stays open with a notice about the payment.
  const connectAndPay = async (isCurrent, confirmNewSeat = false) => {
    if (!isCurrent()) return;
    // This sign-in says itself what comes next.
    forgetUpgrade();
    // The credentials are installed. Keep this attempt current until seat binding settles.
    bindingRef.current = true;
    setFinishStep('binding');
    const installedGeneration = authService.getSessionGeneration();
    const sessionCurrent = (generation) => isCurrent() && authService.getSessionGeneration() === generation;
    try {
      const openNumber = getOpenNumber();
      const found = await resolveActiveWhatsAppUser();
      if (!sessionCurrent(installedGeneration)) return;
      // The name and the picture may come later. The number is enough to connect the account.
      const activeWaUser = found?.id === openNumber ? found : { id: openNumber };
      try {
        await authService.bindWhatsApp(activeWaUser, currentLanguage || 'en', {
          isCurrent: () => sessionCurrent(installedGeneration),
          confirmNewSeat,
        });
      } catch (bindErr) {
        if (!sessionCurrent(installedGeneration)) {
          // Another tab ended this sign-in.
          if (isCurrent()) close();
          return;
        }
        const result = bindResult(bindErr);
        if (result === 'asked') {
          const question = seatQuestion(bindErr, activeWaUser);
          resetCredentials();
          setSeatAsked({ ...question, generation: installedGeneration });
          appStartupManager.waitForSeat(question, true);
        } else if (bindErr instanceof StaleSignInError) {
          // As above, before the browser has told this tab.
          void appStartupManager.giveUpSignIn(activeWaUser, currentLanguage);
          close();
        } else if (result === 'ended') {
          const message = t('authSignInAgain', { account: authService.getAccountName() });
          // Not awaited: if the former account cannot be connected either, its notice comes later.
          void appStartupManager.giveUpSignIn(activeWaUser, currentLanguage);
          setMode('login');
          resetFields();
          setNotice(null);
          setErrorMsg(message);
        } else if (result === 'temporary') {
          setSeatAsked(null);
          setBindingRetry(installedGeneration);
          resetCredentials();
        } else {
          // The panel says why, with everything that can be done about it.
          close();
        }
        return;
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
      await rereadPlan();
    } finally {
      if (isCurrent()) setFinishStep(null);
    }
    if (!sessionCurrent(generation)) return;
    const subscription = getCachedSubscriptionSnapshot();
    let upgrade = pendingUpgrade;
    let why = null;
    if (signingUpRef.current) {
      // A new account has the Pro trial. Google may also sign in to an account whose trial or plan ended.
      const wantsPro = pendingUpgrade?.planCode === 'pro' && subscription?.status && !isOnTrial(subscription);
      upgrade = signUpPlan.planCode === 'business' ? signUpPlan : wantsPro ? pendingUpgrade : null;
      // Google does not tell whether the account is new, and the user asked for the payment.
      if (!upgrade && signingUpRef.current === 'google' && pendingUpgrade?.planCode === 'pro' && isOnTrial(subscription)) {
        why = { key: 'authTrialRunning' };
      }
    }
    setPendingUpgrade(null);
    resetFields();
    if (upgrade?.planCode && hasPaidPlan(subscription)) {
      why = { key: 'authExistingPlan', params: { plan: t(subscription.planCode === 'business' ? 'billingBusinessPlan' : 'billingProPlan') } };
    }
    if (why) {
      // Closing the notice reports the sign-in.
      setNoPayment(why);
      return true;
    }
    setIsOpen(false);

    const checkoutCurrent = () => sessionCurrent(generation) && authService.isAuthenticated();
    let reopenUpgrade = null;
    if (upgrade?.planCode && !subscription) {
      // The account may already pay.
      reopenUpgrade = { checkoutFailed: true, interval: upgrade.interval === 'year' ? 'year' : 'month', planCode: upgrade.planCode };
    } else if (upgrade?.planCode) {
      const interval = upgrade.interval === 'year' ? 'year' : 'month';
      let anotherDialogOpened = false;
      const markAnotherDialog = () => { anotherDialogOpened = true; };
      for (const name of CHECKOUT_DIALOG_EVENTS) window.addEventListener(name, markAnotherDialog);
      try {
        const checkoutUrl = await billingService.createCheckoutSession({
          planCode: upgrade.planCode,
          interval,
        });
        if (checkoutCurrent()) openPaymentPage(checkoutUrl);
      } catch (error) {
        if (checkoutCurrent() && !anotherDialogOpened && !isCheckoutHandledByAnotherDialog(error)) {
          reopenUpgrade = { checkoutFailed: true, interval, planCode: upgrade.planCode };
        }
      } finally {
        for (const name of CHECKOUT_DIALOG_EVENTS) window.removeEventListener(name, markAnotherDialog);
      }
    }

    // The dialog is closed: whoever waited for this sign-in (e.g. a CSV send) may continue,
    // unless the user signed out or another sign-in started meanwhile.
    if (isLeaving()) {
      if (reopenUpgrade) keepUpgrade(currentAccount(), reopenUpgrade);
    } else if (checkoutCurrent()) {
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

  const useSeat = async () => {
    if (bindingRef.current) return;
    if (authService.getSessionGeneration() !== seatAsked.generation) {
      close();
      return;
    }
    await completeSignIn(beginAttempt(), true).catch((error) => showError(error, 'login'));
  };

  const beginAttempt = () => {
    dropRefusalNotice();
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

  const fieldId = (field) => `wapro-auth-${{ googleVerify: 'google-', registerCode: 'sign-up-' }[mode] || ''}${field}`;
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
      if (mode === 'reset' && !CODE_PATTERN.test(code)) return ['code', 'authCodeInvalidFormat'];
      if ([...password].length < 8) return ['password', 'billingAuthPasswordHint'];
      if (new TextEncoder().encode(password).length > 72) return ['password', 'authErrorPasswordTooLong'];
    }
    if (mode === 'reset' && password !== confirmPassword) return ['password-confirm', 'authPasswordMismatch'];
    return null;
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    // A new code is on its way: the one typed may be about to stop working.
    if (codeSending || (mode === 'login' && !number)) return;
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
        const wait = await requestSignUpCode(email, locale);
        if (!isCurrent()) return;
        if (wait) {
          setErrorMsg(`${t('authErrorResendCooldown')} ${resendWaitLabel(t, wait)}`);
          return;
        }
        setCode('');
        setMode('registerCode');
        return;
      }
      signingUpRef.current = null;
      await authService.login({
        email: email.trim(),
        password,
      }, { isCurrent });
      await completeSignIn(isCurrent);
    } catch (err) {
      if (isCurrent()) showError(err, { register: 'sendCode', reset: 'reset' }[mode] || 'login');
    } finally {
      if (isCurrent()) setSubmitting(false);
    }
  };

  // Second step of sign-up: the account is created with the code.
  const submitSignUpCode = async (value) => {
    if (busy || codeSending || !number) return;
    setErrorMsg('');
    setCodeError('');
    if (!CODE_PATTERN.test(value)) {
      showFieldError('code', t('authCodeInvalidFormat'));
      return;
    }
    const isCurrent = beginAttempt();
    setSubmitting(true);
    try {
      signingUpRef.current = 'code';
      await authService.register({ email: email.trim(), password, locale, code: value }, { isCurrent });
      forgetSignUpCode(email);
      await completeSignIn(isCurrent);
    } catch (err) {
      if (isCurrent()) showError(err, 'register');
    } finally {
      if (isCurrent()) setSubmitting(false);
    }
  };

  const changeSignUpEmail = () => {
    attemptRef.current += 1;
    setErrorMsg('');
    setCode('');
    setCodeError('');
    setMode('register');
  };

  // Google: get a credential (ID token or desktop code), then sign in. When the server asks for an
  // email code, keep the credential (ID token) or ask for the email (desktop) and verify.
  // expectEmail (desktop, after the email check): the new Google authorization must be that account.
  const signInWithGoogle = async (credential, emailCode, isCurrent, expectEmail) => {
    const extras = {
      emailCode: emailCode || undefined,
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
    if (googleBusyRef.current || !number) return;
    const isCurrent = beginAttempt();
    setErrorMsg('');
    setFieldError(null);
    setSuccessMsg('');
    googleBusyRef.current = true;
    setGoogleBusy(true);
    signingUpRef.current = mode === 'register' ? 'google' : null;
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
    if (codeSending || !number) return;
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
      aria-describedby={seatAsked && !finishing ? 'wapro-auth-seat-question' : undefined}
    >
      <div ref={dialogRef} tabIndex={-1} className="w-full max-w-md max-h-full overflow-y-auto rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 dark:border-gray-700 bg-[#FAF9FF] dark:bg-gray-800/80">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#5B3BEA] text-white flex items-center justify-center">
              <Sparkles size={16} />
            </div>
            <div>
              <h2 id="wapro-auth-modal-title" className="text-base font-semibold text-[#16132B] dark:text-gray-100">
                {noPayment ? t('authModalTitle') : mode === 'reset' ? t('authResetTitle') : ['googleVerify', 'registerCode'].includes(mode) ? t('authGoogleVerifyTitle') : t('authModalTitle')}
              </h2>
              {/* Business has no trial. */}
              {mode === 'login' && !noPayment && !seatAsked && pendingUpgrade?.planCode !== 'business' && (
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
        {!finishing && seatAsked && (
          <div className="p-6 space-y-3 text-sm text-gray-700 dark:text-gray-200">
            <p id="wapro-auth-seat-question" ref={seatQuestionRef} tabIndex={-1} className="outline-none">
              {t('authSeatQuestion', { number: seatAsked.phone })}
            </p>
            {seatAsked.seatLimit !== undefined && (
              <p>{t('authSeatsInUse', { used: seatAsked.seatsUsed, limit: seatAsked.seatLimit })}</p>
            )}
            {!authService.hasFormerSession() && (
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('authSeatCancelHint')}</p>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={refuseSeat} className="btn-secondary">{t('cancel')}</button>
              <button type="button" onClick={useSeat} className="btn-primary">{t('authSeatUse')}</button>
            </div>
          </div>
        )}
        {!finishing && !seatAsked && bindingRetry !== null && (
          <div className="p-6">
              <p role="alert" className="mb-3 text-sm text-[#B42318] dark:text-red-300">{t('authWhatsAppBindingFailed')}</p>
              <button type="button" autoFocus onClick={retryBinding} className="btn-primary w-full">
                {t('authWhatsAppBindingRetry')}
              </button>
          </div>
        )}
        {noPayment && (
          <div className="p-6">
            <p role="status" className="mb-3 text-sm text-gray-700 dark:text-gray-200">
              {t(noPayment.key, noPayment.params)}
            </p>
            <button type="button" autoFocus onClick={close} className="btn-primary w-full">{t('close')}</button>
          </div>
        )}
        {!finishing && bindingRetry === null && !seatAsked && !noPayment && (
        <div className="p-6">
          {mode !== 'reset' && (
            <p role="status" className="mb-4 text-xs text-gray-500 dark:text-gray-400">
              {number ? t('authForNumber', { number: number.split('@')[0] }) : t('authWaitingForNumber')}
            </p>
          )}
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

          {notice && mode !== 'googleVerify' && mode !== 'registerCode' && (
            <div className="mb-4 flex items-start gap-2 rounded-lg border border-[#D9D0FF] bg-[#F7F5FF] px-3 py-2.5 text-xs text-[#4A2BC9] dark:border-gray-600 dark:bg-gray-900 dark:text-[#B9A8FF]">
              <Info size={15} className="mt-0.5 flex-shrink-0" />
              <span>{notice.key ? t(notice.key, notice.params) : notice.text}</span>
            </div>
          )}

          {firstAccount && mode !== 'reset' && (
            <p className="mb-4 text-xs text-gray-500 dark:text-gray-400">{t('authContentBefore')}</p>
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

          {mode === 'registerCode' ? (
            <SignUpCodeStep
              id={fieldId('code')}
              email={email.trim()}
              value={code}
              onChange={changeCode}
              onSubmit={submitSignUpCode}
              onChangeEmail={changeSignUpEmail}
              onSignIn={() => switchMode('login')}
              onSendingChange={setCodeSending}
              error={codeError}
              onError={setCodeError}
              busy={busy}
              waiting={!number}
              locale={locale}
              t={t}
            />
          ) : mode === 'googleVerify' ? (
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
                disabled={busy || codeSending || !number}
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
                    disabled={busy || !number}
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

                {mode === 'reset' && (
                  <CodeInput
                    id="wapro-auth-code"
                    email={email}
                    purpose="reset_password"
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

                {mode === 'register' && <SignUpPlan value={signUpPlan} onChange={setSignUpPlan} t={t} />}

                {mode === 'login' && (
                  <div className="text-right">
                    <button type="button" disabled={busy} onClick={() => switchMode('reset')} className="text-xs text-[#4A2BC9] hover:underline dark:text-[#B9A8FF]">
                      {t('authForgotPassword')}
                    </button>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy || codeSending || (mode === 'login' && !number)}
                  className="w-full mt-2 inline-flex items-center justify-center gap-2 rounded-xl bg-[#5B3BEA] hover:bg-[#4A2BC9] disabled:opacity-60 px-4 py-2.5 text-sm font-semibold text-white transition-colors"
                >
                  {submitting && <Loader2 size={16} className="animate-spin" />}
                  <span>
                    {submitting
                      ? t('billingAuthSubmitting')
                      : mode === 'register'
                        ? t(signUpPlan.planCode === 'business' ? 'authSignUpPay' : 'billingAuthRegisterSubmit')
                        : mode === 'reset'
                          ? t('authResetSubmit')
                          : t('billingAuthSignInSubmit')}
                  </span>
                </button>

                {mode === 'register' && signUpPlan.planCode === 'business' && (
                  <p className="text-center text-[11px] text-gray-500 dark:text-gray-400">{t('authSignUpPayHint')}</p>
                )}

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
