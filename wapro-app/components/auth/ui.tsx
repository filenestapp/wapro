'use client';

import { forwardRef, useEffect, useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export const inputClass =
  'w-full h-[42px] px-3 text-[15px] text-[#16132B] bg-white border border-[#E8E6F2] rounded-lg placeholder:text-[#8E8BA3] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] focus:border-[#5B3BEA] disabled:bg-[#F5F3FC] disabled:cursor-not-allowed aria-[invalid=true]:border-[#B42318]';

export const linkButtonClass =
  'text-sm font-medium text-[#5B3BEA] hover:text-[#4A2BC9] disabled:text-[#6B6882] disabled:cursor-not-allowed rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA]';

interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  hint?: ReactNode;
}

/** A labelled input whose error is announced and tied to the field. */
export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, error, hint, id, className, ...rest },
  ref
) {
  const autoId = useId();
  const fieldId = id || autoId;
  const errorId = `${fieldId}-error`;
  const hintId = `${fieldId}-hint`;
  const describedBy = [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div>
      <label htmlFor={fieldId} className="block text-sm font-medium text-[#16132B] mb-2">
        {label}
      </label>
      <input
        ref={ref}
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={`${inputClass} ${className || ''}`}
        {...rest}
      />
      {hint && (
        <p id={hintId} className="mt-1.5 text-xs text-[#6B6882] [overflow-wrap:anywhere]">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="mt-1.5 text-sm text-[#B42318] [overflow-wrap:anywhere]" role="alert">
          {error}
        </p>
      )}
    </div>
  );
});

export function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <p className="text-[#B42318] text-sm bg-[#FEE2E2] border border-[#FECACA] p-3 rounded-lg" role="alert">
      {children}
    </p>
  );
}

export function NoticeBox({ children }: { children: ReactNode }) {
  return (
    <p className="text-[#1F5132] text-sm bg-[#E7F6EC] border border-[#B7E4C7] p-3 rounded-lg" role="status">
      {children}
    </p>
  );
}

export function PrimaryButton({ busy, busyLabel, children, disabled, ...rest }: {
  busy?: boolean;
  busyLabel?: string;
  children: ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="submit"
      disabled={busy || disabled}
      className="w-full h-10 bg-[#5B3BEA] hover:bg-[#4A2BC9] active:bg-[#3C20B0] text-white font-medium rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] focus-visible:ring-offset-2"
      {...rest}
    >
      {busy ? (
        <span className="flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          {busyLabel}
        </span>
      ) : (
        children
      )}
    </button>
  );
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// The server stores at most 191 characters.
export const isValidEmail = (value: string) => EMAIL_PATTERN.test(value.trim()) && [...value.trim()].length <= 191;

/** Contract: at least 8 characters, at most 72 bytes. Returns an i18n key, or null when valid. */
export const passwordProblem = (value: string): string | null => {
  if ([...value].length < 8) return 'auth.error.weakPassword';
  if (new TextEncoder().encode(value).length > 72) return 'auth.error.PASSWORD_TOO_LONG';
  return null;
};

/** The API locale for emails: zh or en. */
export const apiLocale = (language: string | undefined) => ((language || '').startsWith('zh') ? 'zh' : 'en');

/** False in the exported HTML and until React has taken over the page. */
export function useHydrated(): boolean {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  return hydrated;
}

/** Moves focus to the first field (by name, in this order) that has an error. */
export function focusFirstInvalid(form: HTMLFormElement | null, names: string[]) {
  for (const name of names) {
    const field = form?.querySelector<HTMLInputElement>(`[name="${name}"]`);
    if (field) {
      field.focus();
      return;
    }
  }
}
