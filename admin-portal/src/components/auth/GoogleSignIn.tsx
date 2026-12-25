import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Divider, Form, Modal, Space, Typography } from 'antd';
import { useIntl } from 'react-intl';
import { getGoogleClientId } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { authErrorCode, authErrorMessage } from '../../utils/authErrors';
import CodeField, { CODE_FIELD_ERRORS } from './CodeField';

interface GoogleCredentialResponse {
  credential?: string;
  // The rendering button's `state`, returned when the user signed in with that button.
  state?: string;
}

interface GoogleAccountsId {
  initialize: (config: { client_id: string; callback: (response: GoogleCredentialResponse) => void; ux_mode?: 'popup' }) => void;
  renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void;
  cancel?: () => void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleAccountsId } };
  }
}

const GIS_SRC = 'https://accounts.google.com/gsi/client';
let gisLoader: Promise<void> | null = null;
let gisInitializedFor: string | null = null;
// GIS is initialized once per page. Each rendered button carries its own `state`, which GIS
// returns with the credential, so the credential goes to the button that opened the popup and only
// while that button is mounted: a popup completed after the user moved to another page is dropped.
type CredentialHandler = (idToken: string) => void;
const handlersByState = new Map<string, CredentialHandler>();
let nextButtonState = 0;
const deliverCredential = (response: GoogleCredentialResponse) => {
  const handler = response.state ? handlersByState.get(response.state) : undefined;
  if (handler && response.credential) handler(response.credential);
};

const loadGoogleIdentityServices = (): Promise<void> => {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!gisLoader) {
    gisLoader = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = GIS_SRC;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => {
        gisLoader = null;
        script.remove();
        reject(new Error('Google Identity Services failed to load'));
      };
      document.head.appendChild(script);
    });
  }
  return gisLoader;
};

// The email claim of a Google ID token, only to address the verification code; the server
// verifies the token itself.
const emailFromIdToken = (idToken: string): string => {
  try {
    const payload = idToken.split('.')[1] ?? '';
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '=');
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const email = JSON.parse(new TextDecoder().decode(bytes))?.email;
    return typeof email === 'string' && /^[^\s@]+@[^\s@]+$/.test(email.trim()) ? email.trim() : '';
  } catch {
    return '';
  }
};

interface GoogleSignInProps {
  // login: only an existing admin gets in. register: a new Google account gets a workspace.
  mode: 'login' | 'register';
  locale: string;
  onSignedIn: () => void;
  onError: (message: string | null) => void;
}

// "Continue with Google" (contract §5 on the login page, §4.1 item 8 on the register page). Hidden when no Google client ID is configured.
const GoogleSignIn: React.FC<GoogleSignInProps> = ({ mode, locale, onSignedIn, onError }) => {
  const intl = useIntl();
  const { loginWithGoogle, registerWithGoogle, cancelPendingSignIn, currentAttempt } = useAuth();
  // The sign-in marker when this button was clicked; a credential that arrives after another
  // sign-in started (for example a password login) is dropped.
  const clickedAt = useRef<number | null>(null);
  const mounted = useRef(true);
  const clientId = getGoogleClientId();
  const buttonRef = useRef<HTMLDivElement>(null);
  const [rendered, setRendered] = useState(false);
  const [pending, setPending] = useState<{ idToken: string; email: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [form] = Form.useForm<{ code: string }>();

  const apiLocale = locale.startsWith('zh') ? 'zh' : 'en';
  const failed = () => intl.formatMessage({ id: 'auth.error.GOOGLE_TOKEN_INVALID', defaultMessage: 'Google sign-in failed. Please try again.' });

  const signIn = (idToken: string, emailCode?: string) =>
    mode === 'login'
      ? loginWithGoogle(idToken)
      : registerWithGoogle({ idToken, emailCode, locale: apiLocale });

  const handleCredential = async (idToken: string) => {
    onError(null);
    try {
      if ((await signIn(idToken)) && mounted.current) onSignedIn();
    } catch (err) {
      // A cancelled attempt resolves false instead of throwing, so this error is current.
      if (!mounted.current) return;
      if (authErrorCode(err) === 'GOOGLE_EMAIL_CODE_REQUIRED') {
        const email = emailFromIdToken(idToken);
        if (!email) {
          onError(failed());
          return;
        }
        form.resetFields();
        setModalError(null);
        setPending({ idToken, email });
        return;
      }
      onError(authErrorMessage(intl, err, failed()));
    }
  };

  // The latest handler, so the page-wide GIS callback sees current props.
  const handlerRef = useRef(handleCredential);
  handlerRef.current = handleCredential;

  // This button's credential handler, registered while mounted.
  const buttonState = useRef(`wapro-gis-${(nextButtonState += 1)}`).current;
  useEffect(() => {
    mounted.current = true;
    handlersByState.set(buttonState, (idToken) => {
      const clicked = clickedAt.current;
      clickedAt.current = null;
      if (clicked === null || clicked !== currentAttempt()) return;
      handlerRef.current(idToken);
    });
    return () => {
      mounted.current = false;
      handlersByState.delete(buttonState);
    };
  }, []);

  // The width the button may use: its container's, measured while visible, within GIS's 200-400px.
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const measure = () => setWidth(Math.round(container.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [clientId]);
  const buttonWidth = Math.max(200, Math.min(400, width || 200));

  useEffect(() => {
    if (!clientId || !width) return undefined;
    let current = true;
    loadGoogleIdentityServices()
      .then(() => {
        const gis = window.google?.accounts?.id;
        if (!current || !gis || !buttonRef.current) return;
        if (gisInitializedFor !== clientId) {
          gis.initialize({
            client_id: clientId,
            ux_mode: 'popup',
            callback: (response) => {
              deliverCredential(response);
            },
          });
          gisInitializedFor = clientId;
        }
        buttonRef.current.innerHTML = '';
        gis.renderButton(buttonRef.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          width: buttonWidth,
          locale: apiLocale === 'zh' ? 'zh_CN' : 'en',
          state: buttonState,
          click_listener: () => {
            clickedAt.current = currentAttempt();
          },
        });
        setRendered(buttonRef.current.childElementCount > 0);
      })
      .catch(() => {
        if (current) setRendered(false);
      });
    return () => {
      current = false;
    };
  }, [clientId, apiLocale, buttonWidth]);

  if (!clientId) return null;

  const closeModal = () => {
    cancelPendingSignIn();
    setPending(null);
    setSubmitting(false);
  };

  const submitCode = async ({ code }: { code: string }) => {
    if (!pending) return;
    setSubmitting(true);
    setModalError(null);
    try {
      const signedIn = await signIn(pending.idToken, code.trim());
      if (!mounted.current) return;
      if (signedIn) {
        setPending(null);
        onSignedIn();
      }
    } catch (err) {
      if (!mounted.current) return;
      if (authErrorCode(err) === 'GOOGLE_TOKEN_INVALID') {
        // The Google ID token is no longer accepted (it may have expired): start over.
        setPending(null);
        onError(intl.formatMessage({ id: 'auth.google.retry', defaultMessage: 'Google could not confirm your sign-in. Click "Continue with Google" again.' }));
        return;
      }
      const message = authErrorMessage(intl, err, failed());
      if (CODE_FIELD_ERRORS.has(String(authErrorCode(err)))) {
        form.setFields([{ name: 'code', errors: [message] }]);
      } else {
        setModalError(message);
      }
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  };

  return (
    <>
      <div ref={containerRef} style={{ width: '100%' }}>
        <div className="auth-page__google" ref={buttonRef} data-testid="google-signin" hidden={!rendered} />
      </div>
      {rendered && (
        <Divider plain style={{ margin: '4px 0' }}>
          {intl.formatMessage({ id: 'auth.or', defaultMessage: 'or' })}
        </Divider>
      )}
      <Modal
        open={!!pending}
        title={intl.formatMessage({ id: 'auth.google.verifyTitle', defaultMessage: 'Verify your email' })}
        onCancel={closeModal}
        closable={{ 'aria-label': intl.formatMessage({ id: 'auth.close', defaultMessage: 'Close' }) }}
        footer={null}
        destroyOnClose
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            {intl.formatMessage(
              { id: 'auth.google.verifyBody', defaultMessage: 'To create a workspace with {email}, enter the code we email to that address.' },
              { email: pending?.email ?? '' },
            )}
          </Typography.Text>
          {modalError && <Alert type="error" showIcon message={modalError} />}
          <Form form={form} name="googleVerify" layout="vertical" onFinish={submitCode} requiredMark={false}>
            <CodeField
              purpose="register"
              locale={locale}
              email={pending?.email}
              validateEmail={async () => pending?.email || undefined}
              onError={setModalError}
            />
            <Button type="primary" htmlType="submit" size="large" loading={submitting} block>
              {intl.formatMessage({ id: 'auth.google.verifySubmit', defaultMessage: 'Verify and continue' })}
            </Button>
          </Form>
        </Space>
      </Modal>
    </>
  );
};

export default GoogleSignIn;
