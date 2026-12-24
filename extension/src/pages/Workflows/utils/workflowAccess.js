// Which parts of Flows the current plan and role allow.
//
// Ordinary flows (messages, delays, confirmations, linked flows, schedules) follow the
// workflow:* operations. Steps that run an integration action are a Business feature: they need
// the plan's plugins_webhooks entitlement and the workflow page. The server decides which actions
// a person can run. Anything unclear is denied.
import { useEffect, useMemo, useState } from 'react';
import { authService } from '../../../services/authService';
import {
  getCachedSubscriptionSnapshot,
  getValidOfflineEntitlementLease,
  isSeatOverLimit,
  rereadPlan,
} from '../../../services/billingService';
import { openSignInPrompt } from '../../../services/auth/signInPrompt';
import { t } from '../../../utils/translation';
import { WORKFLOW_NODE_TYPES } from './workflowGraph';

export const WORKFLOW_INTEGRATION_DENIED = 'WORKFLOW_INTEGRATION_ACCESS_DENIED';
export const WORKFLOW_INTEGRATION_FEATURE = 'plugins_webhooks';
export const WORKFLOW_PLAN_UNKNOWN = 'WORKFLOW_PLAN_UNKNOWN';
export const WORKFLOW_PLAN_UNKNOWN_CODE = -2;

/** `integrations` tells whether steps that run an integration action may be added, changed and run. */
export const getWorkflowAccess = (pages, features) => ({
  integrations: features?.[WORKFLOW_INTEGRATION_FEATURE] === true && pages?.workflow === true,
});

const parseAction = (action) => {
  if (!action) return {};
  if (typeof action === 'string') {
    try {
      const parsed = JSON.parse(action);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof action === 'object' ? action : {};
};

export const graphUsesIntegration = (graph) => (
  Array.isArray(graph?.nodes) && graph.nodes.some((node) => node?.type === WORKFLOW_NODE_TYPES.WEBHOOK)
);

/**
 * Whether a stored flow's own steps run an integration action. Mirrors how flows run: a flow chart
 * runs its nodes, message content sends a message, anything else is an integration step.
 */
export const actionUsesIntegration = (action) => {
  const config = parseAction(action);
  if (config.workflowGraph) return graphUsesIntegration(config.workflowGraph);
  return !(config.customMessage || config.messageTemplateId);
};

export const flowUsesIntegration = (workflow) => (
  Boolean(workflow) && !workflow.isDefault && actionUsesIntegration(workflow.action)
);

/** Whether the current access cannot run or edit this flow as it is saved. Unknown access denies. */
export const flowBlockedFor = (access, workflow) => access?.integrations !== true && flowUsesIntegration(workflow);
export const actionBlockedFor = (access, action) => access?.integrations !== true && actionUsesIntegration(action);
export const graphBlockedFor = (access, graph) => access?.integrations !== true && graphUsesIntegration(graph);

// Latest permissions published to the panel. Sign-in, refresh, subscription snapshots,
// downgrade and sign-out all dispatch this event.
let latestPermissions = null;
if (typeof window !== 'undefined') {
  window.addEventListener('auth:permissions-updated', (event) => {
    latestPermissions = event?.detail || null;
  });
}

const currentPermissions = () => {
  if (latestPermissions) return latestPermissions;
  try {
    return authService.getState()?.lastPermissions || null;
  } catch {
    return null;
  }
};

const currentFeatures = () => {
  try {
    return getCachedSubscriptionSnapshot()?.features || null;
  } catch {
    return null;
  }
};

/** Access right now, for code outside React such as flow execution. */
export const getCurrentWorkflowAccess = () => {
  const permissions = currentPermissions();
  return getWorkflowAccess(permissions?.pages, currentFeatures());
};

/** Access for the Flows page; follows plan and permission changes while it is open. */
export const useWorkflowAccess = (pages) => {
  const [features, setFeatures] = useState(currentFeatures);
  useEffect(() => {
    const refresh = () => setFeatures(currentFeatures());
    window.addEventListener('billing:subscription-updated', refresh);
    // Sign-out removes the plan snapshot and then publishes default permissions.
    window.addEventListener('auth:permissions-updated', refresh);
    return () => {
      window.removeEventListener('billing:subscription-updated', refresh);
      window.removeEventListener('auth:permissions-updated', refresh);
    };
  }, []);
  return useMemo(() => getWorkflowAccess(pages, features), [pages, features]);
};

export class WorkflowIntegrationAccessError extends Error {
  constructor() {
    super(WORKFLOW_INTEGRATION_DENIED);
    this.name = 'WorkflowIntegrationAccessError';
    this.code = WORKFLOW_INTEGRATION_DENIED;
  }
}

/** Throws before an integration action runs without access. */
export const assertWorkflowIntegrationAccess = () => {
  if (!getCurrentWorkflowAccess().integrations) throw new WorkflowIntegrationAccessError();
};

// Track which refusal causes have already shown a prompt in this panel session.
const promptedFlowAccessCauses = new Set();

export const resetFlowAccessPrompts = () => {
  promptedFlowAccessCauses.clear();
};

export const flowPlanDeniedMessage = (reason) => {
  if (reason === 'signIn') return t('authRequiredFlows');
  if (reason === 'verify') return t('accessVerify');
  return t(isSeatOverLimit() ? 'accessSeatOverLimit' : 'flowPlanUpgradeRequired');
};

/**
 * Shows the sign-in, email verification, or upgrade prompt for a refused Flow run,
 * at most once per panel session and cause.
 */
export const notifyFlowPlanDenied = (reason) => {
  if (!reason || promptedFlowAccessCauses.has(reason)) return false;
  promptedFlowAccessCauses.add(reason);
  if (typeof window === 'undefined') return true;
  if (reason === 'signIn') {
    openSignInPrompt('authRequiredFlows');
  } else if (reason === 'verify') {
    window.dispatchEvent(new CustomEvent('billing:open-account-email'));
  } else {
    window.dispatchEvent(new CustomEvent('billing:open-upgrade', {
      detail: {
        code: 'UPGRADE_REQUIRED',
        feature: 'workflow',
        message: flowPlanDeniedMessage('upgrade'),
      },
    }));
  }
  return true;
};

export const flowPlanUnknownMessage = () => t('flowPlanCheckUnavailable');

export const isWorkflowPlanUnknownResult = (result) => Boolean(
  result && (result.code === WORKFLOW_PLAN_UNKNOWN_CODE || result.data?.code === WORKFLOW_PLAN_UNKNOWN)
);

export class WorkflowPlanUnknownError extends Error {
  constructor() {
    super(flowPlanUnknownMessage());
    this.name = 'WorkflowPlanUnknownError';
    this.code = WORKFLOW_PLAN_UNKNOWN;
  }
}

export class WorkflowPlanAccessError extends Error {
  constructor(reason) {
    super(flowPlanDeniedMessage(reason));
    this.name = 'WorkflowPlanAccessError';
    this.reason = reason;
    this.code = reason === 'signIn'
      ? 'SIGN_IN_REQUIRED'
      : reason === 'verify'
        ? 'EMAIL_VERIFICATION_REQUIRED'
        : 'UPGRADE_REQUIRED';
  }
}

/**
 * Decides from the current auth session, cached plan snapshot, and offline entitlement lease
 * whether Flows are allowed by the account and plan, separate from role grants.
 *
 * Returns:
 * - { status: 'allowed' }
 * - { status: 'unknown' } (signed in, plan not loaded yet for this workspace or stale)
 * - { status: 'denied', reason: 'signIn' | 'upgrade' | 'verify' }
 */
export const getFlowPlanDecision = (nowMs = Date.now()) => {
  if (!authService.isAuthenticated()) {
    return { status: 'denied', reason: 'signIn' };
  }

  let state = null;
  try {
    state = authService.getState();
  } catch {
    state = null;
  }

  const tenantId = state?.userAuth?.tenant?.id;
  const userId = state?.userAuth?.user?.id || state?.userId;

  let snapshot = null;
  try {
    snapshot = getCachedSubscriptionSnapshot();
  } catch {
    snapshot = null;
  }

  if (!snapshot) {
    return { status: 'unknown' };
  }

  if (snapshot.verificationOnly) {
    const scope = tenantId && userId ? `${tenantId}:${userId}` : undefined;
    if (snapshot.verificationScope && scope && snapshot.verificationScope !== scope) {
      return { status: 'unknown' };
    }
    return snapshot.emailVerificationRequired
      ? { status: 'denied', reason: 'verify' }
      : { status: 'unknown' };
  }

  if (!tenantId || !('tenantId' in snapshot) || snapshot.tenantId !== tenantId) {
    return { status: 'unknown' };
  }

  if (snapshot.emailVerificationRequired === true) {
    return { status: 'denied', reason: 'verify' };
  }

  if (snapshot.pages?.workflow === false || snapshot.effectivePlanCode === 'free') {
    if (snapshot.effectivePlanCode === 'pro' || snapshot.effectivePlanCode === 'business') {
      return { status: 'unknown' };
    }
    return { status: 'denied', reason: 'upgrade' };
  }

  const trialEndsAtMs = snapshot.trialEndsAt ? Date.parse(snapshot.trialEndsAt) : NaN;
  const hasExpiredTrial = snapshot.status === 'trialing'
    && snapshot.effectivePlanCode !== 'free'
    && Number.isFinite(trialEndsAtMs)
    && trialEndsAtMs <= nowMs;
  if (hasExpiredTrial) {
    return { status: 'unknown' };
  }

  const nowSec = Math.floor(nowMs / 1000);
  let lease = null;
  try {
    lease = getValidOfflineEntitlementLease(nowSec);
  } catch {
    lease = null;
  }

  if (lease) {
    return lease.permissions?.pages?.workflow === true
      ? { status: 'allowed' }
      : { status: 'denied', reason: 'upgrade' };
  }

  const hasExpiredLease = (typeof snapshot.entitlementExpiresAt === 'number'
    && snapshot.entitlementExpiresAt <= nowSec)
    || Boolean(snapshot.entitlementToken);

  if (hasExpiredLease || state?.isOnline === false) {
    return { status: 'unknown' };
  }

  if (snapshot.pages?.workflow === true) {
    return { status: 'allowed' };
  }

  return { status: 'unknown' };
};

/**
 * Checks whether the current account and plan allow running a saved Flow.
 * If the plan snapshot has not loaded yet (or its trial/lease date has passed), waits once
 * via rereadPlan(). If the plan is still unknown, throws WorkflowPlanUnknownError without
 * running or prompting so callers can try again later.
 *
 * @param {{ assertCurrent?: () => void }} [session]
 */
export const ensureFlowPlanAccess = async (session) => {
  let decision = getFlowPlanDecision();
  if (decision.status === 'unknown') {
    await rereadPlan();
    session?.assertCurrent?.();
    decision = getFlowPlanDecision();
  }
  if (decision.status === 'unknown') {
    throw new WorkflowPlanUnknownError();
  }
  if (decision.status === 'denied') {
    notifyFlowPlanDenied(decision.reason);
    throw new WorkflowPlanAccessError(decision.reason);
  }
  session?.assertCurrent?.();
  promptedFlowAccessCauses.clear();
};
