'use client';

import { useEffect, useRef, useState } from 'react';
import { getGoogleClientId } from '@/lib/api';

interface GoogleCredentialResponse {
  credential?: string;
  state?: string;
}

interface GoogleAccountsId {
  initialize: (config: { client_id: string; callback: (response: GoogleCredentialResponse) => void; ux_mode?: 'popup' }) => void;
  renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleAccountsId } };
  }
}

const GIS_SRC = 'https://accounts.google.com/gsi/client';
let gisLoader: Promise<void> | null = null;
let gisInitializedFor: string | null = null;
// GIS is initialized once per page; each rendered button has its own `state`, returned with the
// credential, so a credential reaches only the button that opened the popup, while it is mounted.
const handlersByState = new Map<string, (idToken: string) => void>();
let nextButtonState = 0;

const loadGis = (): Promise<void> => {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!gisLoader) {
    gisLoader = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = GIS_SRC;
      script.async = true;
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

/** The email claim of a Google ID token, only to address a verification code. */
export const emailFromIdToken = (idToken: string): string => {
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

interface GoogleButtonProps {
  locale: 'zh' | 'en';
  disabled?: boolean;
  /** The user opened the Google chooser: returns the sign-in attempt it belongs to. */
  onOpen: () => number;
  onCredential: (idToken: string, attempt: number) => void;
  /** Whether the button is shown (no client ID, or Google failed to load: hidden). */
  onAvailability?: (available: boolean) => void;
}

/**
 * "Continue with Google" via Google Identity Services (contract §4.1 item 8). The client ID is read
 * after mount (runtime-config.js may set it), so the exported HTML and the first render match.
 */
export default function GoogleButton({ locale, disabled, onOpen, onCredential, onAvailability }: GoogleButtonProps) {
  const [clientId, setClientId] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLDivElement>(null);
  const [rendered, setRendered] = useState(false);
  const [width, setWidth] = useState(0);
  // The attempt started when this button was clicked; null when no popup is pending.
  const clicked = useRef<number | null>(null);
  const handlerRef = useRef(onCredential);
  handlerRef.current = onCredential;
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const buttonState = useRef(`wapro-app-gis-${(nextButtonState += 1)}`).current;

  useEffect(() => {
    setClientId(getGoogleClientId());
  }, []);

  useEffect(() => {
    handlersByState.set(buttonState, (idToken) => {
      // Only a popup this button opened, and not while another sign-in runs.
      const attempt = clicked.current;
      clicked.current = null;
      if (attempt === null || disabledRef.current) return;
      handlerRef.current(idToken, attempt);
    });
    return () => {
      handlersByState.delete(buttonState);
    };
  }, [buttonState]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !clientId) return undefined;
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
    loadGis()
      .then(() => {
        const gis = window.google?.accounts?.id;
        if (!current || !gis || !buttonRef.current) return;
        if (gisInitializedFor !== clientId) {
          gis.initialize({
            client_id: clientId,
            ux_mode: 'popup',
            callback: (response) => {
              const handler = response.state ? handlersByState.get(response.state) : undefined;
              if (handler && response.credential) handler(response.credential);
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
          locale: locale === 'zh' ? 'zh_CN' : 'en',
          state: buttonState,
          click_listener: () => {
            clicked.current = openRef.current();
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
  }, [clientId, locale, buttonWidth, buttonState]);

  useEffect(() => {
    onAvailability?.(rendered);
  }, [rendered]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={containerRef} className="w-full flex justify-center" hidden={!clientId}>
      <div
        ref={buttonRef}
        data-testid="google-signin"
        hidden={!rendered}
        // Busy: neither pointer nor keyboard can open another chooser.
        inert={disabled || undefined}
        className={disabled ? 'opacity-60' : undefined}
      />
    </div>
  );
}
