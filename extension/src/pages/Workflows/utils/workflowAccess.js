// Which parts of Flows the current plan and role allow.
//
// Ordinary flows (messages, delays, confirmations, linked flows, schedules) follow the
// workflow:* operations. Web address (webhook) steps are a Business integration: they need
// the plan's plugins_webhooks entitlement and the workflow page, and nothing else, so a
// Business role keeps plain webhooks whether or not it may also manage plugins or keys.
// Saved keys and tokens are separate: they also need the credentials page (and
// credentials:update to add one). The plugins page alone never grants keys, and the
// credentials page alone never grants webhooks without the entitlement. Anything unclear is denied.
import { useEffect, useMemo, useState } from 'react';
import { authService } from '../../../services/authService';
import { getCachedSubscriptionSnapshot } from '../../../services/billingService';
import { WORKFLOW_NODE_TYPES } from './workflowGraph';

export const WORKFLOW_INTEGRATION_DENIED = 'WORKFLOW_INTEGRATION_ACCESS_DENIED';
export const WORKFLOW_INTEGRATION_FEATURE = 'plugins_webhooks';

export const getWorkflowAccess = (pages, operations, features) => {
  const webhooks = features?.[WORKFLOW_INTEGRATION_FEATURE] === true && pages?.workflow === true;
  const readCredentials = webhooks && pages?.credentials === true;
  return {
    // Kept as the name the editor and designer use for "may add or run web address steps".
    integrations: webhooks,
    webhooks,
    readCredentials,
    createCredentials: readCredentials && operations?.['credentials:update'] === true,
  };
};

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

const hasSecret = (config) => Boolean(config?.credentialId) || Boolean(config?.token) || Boolean(config?.manualToken);

const NO_NEEDS = Object.freeze({ webhooks: false, credentials: false });

/** What a flow chart's own steps need: web address steps, and saved keys or tokens on them. */
export const graphIntegrationNeeds = (graph) => {
  const webhookNodes = Array.isArray(graph?.nodes)
    ? graph.nodes.filter((node) => node?.type === WORKFLOW_NODE_TYPES.WEBHOOK)
    : [];
  return { webhooks: webhookNodes.length > 0, credentials: webhookNodes.some((node) => hasSecret(node?.data)) };
};

/**
 * What a stored flow's own steps need. Mirrors how flows run: a flow chart runs its nodes,
 * message content sends a message, anything else is a web address step.
 */
export const actionIntegrationNeeds = (action) => {
  const config = parseAction(action);
  if (config.workflowGraph) return graphIntegrationNeeds(config.workflowGraph);
  if (config.customMessage || config.messageTemplateId) return NO_NEEDS;
  return { webhooks: true, credentials: hasSecret(config) };
};

export const flowIntegrationNeeds = (workflow) => {
  if (!workflow || workflow.isDefault) return NO_NEEDS;
  return actionIntegrationNeeds(workflow.action);
};

/** Whether the given access covers these needs. Unknown access denies. */
export const accessAllows = (access, needs) => (
  (!needs?.webhooks || access?.webhooks === true)
  && (!needs?.credentials || access?.readCredentials === true)
);

export const graphUsesIntegration = (graph) => graphIntegrationNeeds(graph).webhooks;
export const actionUsesIntegration = (action) => actionIntegrationNeeds(action).webhooks;
export const flowUsesIntegration = (workflow) => flowIntegrationNeeds(workflow).webhooks;

/** Whether the current access cannot run or edit this flow as it is saved. */
export const flowBlockedFor = (access, workflow) => !accessAllows(access, flowIntegrationNeeds(workflow));
export const actionBlockedFor = (access, action) => !accessAllows(access, actionIntegrationNeeds(action));
export const graphBlockedFor = (access, graph) => !accessAllows(access, graphIntegrationNeeds(graph));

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
  return getWorkflowAccess(permissions?.pages, permissions?.operations, currentFeatures());
};

/** Access for the Flows page; follows plan and permission changes while it is open. */
export const useWorkflowAccess = (pages, operations) => {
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
  return useMemo(() => getWorkflowAccess(pages, operations, features), [pages, operations, features]);
};

export class WorkflowIntegrationAccessError extends Error {
  constructor() {
    super(WORKFLOW_INTEGRATION_DENIED);
    this.name = 'WorkflowIntegrationAccessError';
    this.code = WORKFLOW_INTEGRATION_DENIED;
  }
}

/**
 * Throws before a web address step runs without access, or before a saved key or token on it
 * is used without key access.
 */
export const assertWorkflowIntegrationAccess = (config) => {
  if (!accessAllows(getCurrentWorkflowAccess(), { webhooks: true, credentials: hasSecret(config) })) {
    throw new WorkflowIntegrationAccessError();
  }
};
