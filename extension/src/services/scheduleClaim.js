import { getCurrentDatabase } from '../utils/database';
import {
  ensureFlowPlanAccess,
  WorkflowPlanUnknownError,
} from '../pages/Workflows/utils/workflowAccess';

export const captureOriginalDatabase = () => {
  try {
    const db = getCurrentDatabase();
    return typeof db?.isOpen === 'function' ? db : null;
  } catch {
    return null;
  }
};

export const isCurrentDatabase = (originalDb) => {
  if (!originalDb) return false;
  try {
    return getCurrentDatabase() === originalDb;
  } catch {
    return false;
  }
};

export const isClaimContextActive = (session, originalDb) => (
  (!session || session.current()) && isCurrentDatabase(originalDb)
);

export const getInFlightKey = (originalDb, recordId) => `${originalDb?.name || 'db'}:${recordId}`;

/**
 * Decide Flow plan access before claiming so an unknown plan leaves the due time or to-do untouched.
 */
export const checkFlowPlanBeforeClaim = async (session, originalDb, fallbackError) => {
  try {
    await ensureFlowPlanAccess(session);
    return isClaimContextActive(session, originalDb)
      ? { status: 'allowed', refusedError: null }
      : { status: 'context-changed', refusedError: null };
  } catch (planError) {
    if (!isClaimContextActive(session, originalDb)) {
      return { status: 'context-changed', refusedError: null };
    }
    if (planError instanceof WorkflowPlanUnknownError) {
      return { status: 'plan-unknown', refusedError: null };
    }
    return {
      status: 'refused',
      refusedError: planError?.message || planError?.toString() || fallbackError,
    };
  }
};
