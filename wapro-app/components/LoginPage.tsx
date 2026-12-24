'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import BrandMark from '@/components/BrandMark';
import { apiClient, hasPaidPlan, WhatsAppNotConnectedError, type AccountAuthResult } from '@/lib/api';
import { authErrorCode, authErrorMsg, type Msg } from '@/lib/authErrors';
import { useI18n } from '@/components/I18nProvider';
import LanguageSwitcher from '@/components/LanguageSwitcher';
import GoogleButton, { emailFromIdToken } from '@/components/auth/GoogleButton';
import { EmailSignInForm, GoogleEmailCodeForm, RegisterForm, ResetPasswordForm, type Attempts, type SignUpPlan } from '@/components/auth/AccountForms';
import PhoneOtpSignIn from '@/components/auth/PhoneOtpSignIn';
import { ErrorBox, NoticeBox, PrimaryButton, apiLocale, linkButtonClass } from '@/components/auth/ui';

type Mode = 'login' | 'register' | 'reset' | 'googleCode' | 'phone';

/**
 * Sign-in for wapro-app (contract §4.1.2: the app needs an account). Google or email + password
 * (with email-code registration and password reset); the WhatsApp code sign-in stays available.
 */
export default function LoginPage() {
  const { t, i18n } = useI18n();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [notice, setNotice] = useState<Msg | null>(null);
  const [error, setError] = useState<Msg | null>(null);
  // Why no payment page opened although Business was chosen.
  const [unpaid, setUnpaid] = useState<{ message: Msg; failed: boolean } | null>(null);
  // Signed in: the user reads `unpaid` before the chats open.
  const [signedIn, setSignedIn] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [googleAvailable, setGoogleAvailable] = useState(false);
  const [pendingGoogle, setPendingGoogle] = useState<{ idToken: string; email: string } | null>(null);
  const [plan, setPlan] = useState<SignUpPlan>({ code: 'pro', interval: 'month' });
  // The second step of sign-up is shown.
  const [verifying, setVerifying] = useState(false);
  // The running sign-in came from the sign-up form, so its plan applies.
  const signingUp = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const switched = useRef(false);
  // One sign-in at a time across Google, the email forms and the WhatsApp code: each start (and
  // each switch between forms) ends the previous attempt, whose result is then dropped.
  const attempt = useRef(0);
  const committed = useRef(false);
  const locale = apiLocale(i18n?.language);

  const attempts: Attempts = {
    start: () => (committed.current ? -1 : ++attempt.current),
    isCurrent: (id) => id === attempt.current,
    locked: googleBusy,
    onBusyChange: setFormBusy,
  };

  useEffect(() => {
    if (apiClient.isAuthenticated()) {
      router.replace('/chats');
    }
  }, [router]);

  // After a switch between forms, focus the new form's heading (not the page).
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    headingRef.current?.focus();
  }, [mode, signedIn]);

  const switchMode = (next: Mode, nextEmail?: string) => {
    attempt.current += 1;
    switched.current = true;
    setGoogleBusy(false);
    setFormBusy(false);
    setError(null);
    setNotice(null);
    setUnpaid(null);
    if (nextEmail !== undefined) setEmail(nextEmail);
    if (next !== 'googleCode') {
      setPendingGoogle(null);
      signingUp.current = next === 'register';
    }
    setVerifying(false);
    setMode(next);
  };

  // Back from the Stripe page: the browser may restore this page as it was, with sign-in finished.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  // Ends every attempt when the page goes away (a late result must not sign in).
  useEffect(() => () => {
    attempt.current += 1;
  }, []);

  const handleSignedIn = async (result: AccountAuthResult) => {
    if (committed.current) return;
    let why: typeof unpaid = null;
    const wantsBusiness = signingUp.current && plan.code === 'business';
    if (wantsBusiness && hasPaidPlan(result.subscription)) {
      // Google signed in to an account that already pays.
      const name = result.subscription!.planCode === 'business' ? 'Business' : 'Pro';
      why = { message: { key: 'auth.existingPlan', vars: { plan: name } }, failed: false };
    } else if (wantsBusiness && !result.subscription) {
      // The server could not read the plan, so the account may already pay.
      why = { message: { key: 'auth.error.checkoutFailed' }, failed: true };
    } else if (wantsBusiness) {
      const mine = attempts.start();
      setGoogleBusy(true);
      try {
        const url = await apiClient.createCheckout(result.token, plan);
        if (!attempts.isCurrent(mine)) return;
        committed.current = true;
        window.location.assign(url);
        return;
      } catch {
        if (!attempts.isCurrent(mine)) return;
        why = { message: { key: 'auth.error.checkoutFailed' }, failed: true };
        setGoogleBusy(false);
      }
    }
    try {
      apiClient.startAccountSession(result);
    } catch (err) {
      // Signed in, but there is no WhatsApp number on this account to work with yet.
      switchMode('login', result?.user?.email || email);
      if (err instanceof WhatsAppNotConnectedError) setNotice({ key: 'auth.error.whatsappNotConnected' });
      else setError(authErrorMsg(err, 'login'));
      setUnpaid(why);
      return;
    }
    if (why) {
      committed.current = true;
      switched.current = true;
      setUnpaid(why);
      setSignedIn(true);
      return;
    }
    commit();
  };

  // The session is set: no other sign-in may replace it before the page changes.
  function commit() {
    committed.current = true;
    attempt.current += 1;
    router.push('/chats');
  }

  const commitPhoneToken = (token: string) => {
    if (committed.current) return;
    apiClient.setToken(token);
    commit();
  };

  const handleGoogleCredential = async (idToken: string, mine: number) => {
    // Dropped when another sign-in started after the Google chooser was opened.
    if (formBusy || committed.current || mine !== attempt.current) return;
    setError(null);
    setNotice(null);
    setGoogleBusy(true);
    try {
      const result = await apiClient.loginWithGoogle({ idToken, locale });
      if (mine !== attempt.current) return;
      await handleSignedIn(result);
    } catch (err) {
      if (mine !== attempt.current) return;
      if (authErrorCode(err) === 'GOOGLE_EMAIL_CODE_REQUIRED') {
        const address = emailFromIdToken(idToken);
        if (address) {
          switchMode('googleCode');
          setPendingGoogle({ idToken, email: address });
          return;
        }
      }
      setError(authErrorMsg(err, 'google'));
    } finally {
      if (mine === attempt.current) setGoogleBusy(false);
    }
  };

  const titles: Record<Mode, { title: string; subtitle: string }> = {
    login: { title: t('login.welcome'), subtitle: t(googleAvailable ? 'auth.signInSubtitle' : 'auth.signInSubtitleEmail') },
    register: verifying
      ? { title: t('auth.googleVerifyTitle'), subtitle: '' }
      : { title: t('auth.registerTitle'), subtitle: t('auth.registerSubtitle') },
    reset: { title: t('auth.resetTitle'), subtitle: t('auth.resetSubtitle') },
    googleCode: { title: t('auth.googleVerifyTitle'), subtitle: '' },
    phone: { title: '', subtitle: '' },
  };
  const unpaidBox = unpaid && (
    <div className="mb-4">
      {unpaid.failed
        ? <ErrorBox>{t(unpaid.message.key, unpaid.message.vars)}</ErrorBox>
        : <NoticeBox>{t(unpaid.message.key, unpaid.message.vars)}</NoticeBox>}
    </div>
  );
  const showGoogle = mode === 'login' || (mode === 'register' && !verifying);

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-b from-[#F3F0FF] via-[#FAF9FF] to-[#FAF9FF] text-[#16132B]">
      <header className="w-full max-w-5xl mx-auto px-4 sm:px-6 pt-4 flex items-center justify-end">
        <LanguageSwitcher />
      </header>

      <main className="flex-1 flex flex-col items-center justify-center px-4 py-8 sm:py-12">
        <div className="mb-5 flex flex-col items-center text-center">
          <BrandMark className="w-14 h-14 mb-4" />
          <h1 className="text-[#16132B] text-2xl sm:text-3xl font-bold tracking-tight mb-1">{t('app.title')}</h1>
          <p className="text-[#46435C] text-sm">{t('app.subtitle')}</p>
        </div>

        <div className="w-full max-w-md">
          <div className="bg-white rounded-2xl shadow-lg border border-[#E8E6F2] p-6 sm:p-8">
            {signedIn ? (
              <>
                <h2 ref={headingRef} tabIndex={-1} className="mb-4 text-xl font-semibold text-[#16132B] focus:outline-none">{t('auth.signedInTitle')}</h2>
                {unpaidBox}
                <PrimaryButton type="button" onClick={commit}>{t('auth.continue')}</PrimaryButton>
              </>
            ) : mode === 'phone' ? (
              <PhoneOtpSignIn attempts={attempts} onCommit={commitPhoneToken} onBack={() => switchMode('login')} />
            ) : (
              <>
                <h2 ref={headingRef} tabIndex={-1} className={`text-xl font-semibold text-[#16132B] focus:outline-none ${titles[mode].subtitle ? 'mb-1.5' : 'mb-4'}`}>{titles[mode].title}</h2>
                {titles[mode].subtitle && <p className="text-[#46435C] text-sm mb-6">{titles[mode].subtitle}</p>}

                {showGoogle && (
                  <div className={googleAvailable ? 'mb-4 space-y-4' : ''}>
                    <GoogleButton
                      key={mode}
                      locale={locale}
                      disabled={googleBusy || formBusy}
                      onOpen={attempts.start}
                      onCredential={handleGoogleCredential}
                      onAvailability={setGoogleAvailable}
                    />
                    {googleAvailable && (
                      <div className="flex items-center gap-3 text-xs text-[#6B6882]" aria-hidden="true">
                        <span className="h-px flex-1 bg-[#E8E6F2]" />
                        {t('auth.or')}
                        <span className="h-px flex-1 bg-[#E8E6F2]" />
                      </div>
                    )}
                    {googleBusy && <p className="text-sm text-center text-[#46435C]" role="status">{t('auth.signingIn')}</p>}
                  </div>
                )}
                {unpaidBox}
                {error && <div className="mb-4"><ErrorBox>{t(error.key, error.vars)}</ErrorBox></div>}

                {mode === 'login' && (
                  <EmailSignInForm
                    attempts={attempts}
                    initialEmail={email}
                    notice={notice}
                    onSignedIn={handleSignedIn}
                    onSwitch={switchMode}
                  />
                )}
                {mode === 'register' && (
                  <RegisterForm
                    attempts={attempts}
                    initialEmail={email}
                    plan={plan}
                    onPlanChange={setPlan}
                    onStep={setVerifying}
                    onSignedIn={handleSignedIn}
                    onSwitch={switchMode}
                  />
                )}
                {mode === 'reset' && (
                  <ResetPasswordForm
                    attempts={attempts}
                    initialEmail={email}
                    onSwitch={switchMode}
                    onDone={(address) => {
                      switchMode('login', address);
                      setNotice({ key: 'auth.resetDone' });
                    }}
                  />
                )}
                {mode === 'googleCode' && pendingGoogle && (
                  <GoogleEmailCodeForm
                    attempts={attempts}
                    idToken={pendingGoogle.idToken}
                    email={pendingGoogle.email}
                    onSignedIn={handleSignedIn}
                    onCancel={() => switchMode('login')}
                    onRestart={(message) => {
                      switchMode('login');
                      setError(message);
                    }}
                  />
                )}

                {mode === 'login' && (
                  <p className="pt-4 mt-4 border-t border-[#E8E6F2] text-sm text-center">
                    <button type="button" className={linkButtonClass} disabled={formBusy || googleBusy} onClick={() => switchMode('phone')}>
                      {t('auth.useWhatsAppCode')}
                    </button>
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </main>

      <footer className="py-6 text-center px-6">
        <p className="text-[#6B6882] text-xs sm:text-sm">
          {t('login.termsPrefix')}{' '}
          <a href="https://wapro.ai/terms" target="_blank" rel="noopener noreferrer" className="text-[#5B3BEA] hover:text-[#4A2BC9] underline underline-offset-2 font-medium">
            {t('login.termsLink')}
          </a>{' '}
          {t('login.termsAnd')}{' '}
          <a href="https://wapro.ai/privacy" target="_blank" rel="noopener noreferrer" className="text-[#5B3BEA] hover:text-[#4A2BC9] underline underline-offset-2 font-medium">
            {t('login.privacyLink')}
          </a>
        </p>
      </footer>
    </div>
  );
}
