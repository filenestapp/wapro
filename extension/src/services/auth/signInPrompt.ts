// Opens the sign-in dialog with a reason (contract §4.1.2 Option A: features that use the cloud
// or AI need an account; local features do not).
export const openSignInPrompt = (noticeKey: string, noticeParams?: Record<string, unknown>): void => {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('billing:open-auth', { detail: { mode: 'register', noticeKey, noticeParams } }));
};
