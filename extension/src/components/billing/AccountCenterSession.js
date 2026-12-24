import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../../services/apiClient';
import { authService } from '../../services/authService';
import * as billing from '../../services/billingService';

function belongsTo(snapshot, tenantId) {
  return tenantId > 0 && snapshot?.tenantId === tenantId;
}

// A cold verification refusal has no subscription or tenantId. Only carry
// the recovery action across the panel, never usage or a lease from a marker.
function verificationPrompt(value, scope) {
  if (!value?.verificationOnly || !value.emailVerificationRequired) return null;
  if (value.verificationScope && value.verificationScope !== scope) return null;
  return { verificationOnly: true, effectivePlanCode: 'free', emailVerificationRequired: true };
}

function readSession() {
  if (!authService.isAuthenticated()) return null;
  const { userAuth, isOnline } = authService.getState?.() || {};
  const { tenant, user, subscription } = userAuth || {};
  const generation = authService.getSessionGeneration?.();
  const scope = tenant?.id && user?.id ? `${tenant.id}:${user.id}` : null;
  const cached = billing.getCachedSubscriptionSnapshot();
  // Never restore paid data on a fresh sign-in without its own snapshot.
  const initial = subscription || (generation === 0 && cached);
  const prompt = verificationPrompt(cached, scope);
  return {
    generation,
    scope,
    tenantId: tenant?.id,
    workspace: tenant?.name,
    name: user?.displayName,
    role: user?.role,
    // A bound seat may have its own email. Only fall back to an email-login
    // principal when the status endpoint cannot supply the workspace hint.
    ownerEmail: user?.role === 'owner' && user.externalId?.startsWith('acct:') ? user.email : null,
    restoredOffline: isOnline === false,
    snapshot: prompt || (belongsTo(initial, tenant?.id) ? initial : null),
  };
}

export function useAccountCenter() {
  const [session, setSession] = useState(readSession);
  const revision = useRef(0);
  const [open, setOpen] = useState(false);
  const [offline, setOffline] = useState(() => !navigator.onLine);
  const [reload, setReload] = useState(0);
  const refresh = () => setReload(value => value + 1);

  useEffect(() => {
    let timer;
    const change = () => {
      revision.current++;
      clearTimeout(timer);
      setOpen(false);
      setReload(0);
      setSession(readSession());
    };
    const update = ({ detail }) => {
      revision.current++;
      if (!authService.isAuthenticated()) return;
      const generation = authService.getSessionGeneration?.();
      setSession(prev => {
        if (!prev || prev.generation !== generation) return prev;
        if (!detail) return { ...prev, snapshot: null, fresh: false };
        const prompt = verificationPrompt(detail, prev.scope);
        if (prompt) return { ...prev, snapshot: prompt, fresh: false };
        return belongsTo(detail, prev.tenantId)
          ? { ...prev, snapshot: detail, fresh: true, failed: false } : prev;
      });
    };
    // Credit headers carry no tenant or session. Re-read the current snapshot
    // instead of displaying a potentially late response from a previous login.
    const credits = () => {
      clearTimeout(timer);
      if (authService.isAuthenticated()) timer = setTimeout(refresh, 350);
    };
    const disconnect = () => setOffline(true);
    const reconnect = () => { setOffline(false); refresh(); };
    const close = () => setOpen(false);
    const events = {
      'auth:session-changed': change,
      'auth:network-recovered': reconnect,
      'billing:subscription-updated': update,
      'billing:credits-updated': credits,
      'billing:email-verification-required': close,
      'billing:open-account-email': close,
      'billing:paywall-required': close,
      'billing:open-upgrade': close,
      'billing:open-auth': close,
      offline: disconnect,
      online: reconnect,
    };
    for (const [name, handler] of Object.entries(events)) window.addEventListener(name, handler);
    return () => {
      clearTimeout(timer);
      for (const [name, handler] of Object.entries(events)) window.removeEventListener(name, handler);
    };
  }, []);

  const generation = session?.generation;
  const tenantId = session?.tenantId;
  useEffect(() => {
    if (generation == null || offline || !reload) return;
    let current = true;
    // Account reads are display-only. The shared billing refresh republishes
    // plan grants, which could replace the user's role-filtered permissions.
    const started = revision.current;
    const request = apiClient.request('/billing/subscription', { method: 'GET', skipWebSocket: true });
    request.then(response => response.data).catch(() => null).then(snapshot => {
      if (!current || started !== revision.current || !authService.isAuthenticated() ||
          generation !== authService.getSessionGeneration()) return;
      setSession(prev => {
        if (prev?.generation !== generation) return prev;
        return belongsTo(snapshot, tenantId)
          ? { ...prev, snapshot, fresh: true, failed: false }
          : { ...prev, fresh: false, failed: true };
      });
    });
    return () => { current = false; };
  }, [generation, tenantId, offline, reload]);

  const snapshot = session?.snapshot;
  const offlineAccess = offline || (session?.restoredOffline && !session.fresh);
  let effectivePlan = snapshot?.effectivePlanCode;
  if (snapshot?.emailVerificationRequired) {
    effectivePlan = 'free';
  } else if (offlineAccess && snapshot) {
    const { getValidOfflineEntitlementLease } = billing;
    const lease = belongsTo(billing.getCachedSubscriptionSnapshot(), tenantId) && getValidOfflineEntitlementLease();
    effectivePlan = lease?.planCode || 'free';
  }
  const managePlan = snapshot?.hasStripeSubscription ||
    (snapshot?.status !== 'trialing' && effectivePlan && effectivePlan !== 'free');

  return {
    session, effectivePlan, managePlan, open, offline, offlineAccess, reload, refresh,
    rename: names => setSession(prev => (prev?.generation === session?.generation
      ? { ...prev, workspace: names.workspaceName, name: names.displayName } : prev)),
    show: () => { setOpen(true); refresh(); },
    close: () => setOpen(false),
  };
}
