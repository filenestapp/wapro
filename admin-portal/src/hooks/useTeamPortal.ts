import { useCallback, useEffect, useRef, useState } from 'react';
import { planAfterRead, type KnownPlan } from '../config/planAccess';
import apiService, { type SubscriptionSnapshot } from '../services/api';

/**
 * Whether the plan of the signed-in workspace includes the whole portal. `teamPortal` is null until
 * the plan was read, and `planReadFailed` is true while that did not work.
 */
export function useTeamPortal(userId: number | undefined, isSuperAdmin: boolean) {
  const [known, setKnown] = useState<KnownPlan | null>(null);

  const currentUser = useRef(userId);
  currentUser.current = userId;

  const updatePlan = useCallback((snapshot: SubscriptionSnapshot) => {
    setKnown(known => planAfterRead(known, userId, currentUser.current, snapshot.features?.team_portal === true));
  }, [userId]);

  useEffect(() => {
    if (userId === undefined || isSuperAdmin) return undefined;
    let current = true;
    const load = () => apiService.getBillingSubscription()
      .then(snapshot => { if (current) updatePlan(snapshot); })
      // A plan that is already known stays.
      .catch(() => { if (current) setKnown(old => (old?.userId === userId ? old : { userId, teamPortal: null })); });
    load();
    window.addEventListener('admin:plan-changed', load);
    // Also after paying in another tab.
    window.addEventListener('focus', load);
    return () => {
      current = false;
      window.removeEventListener('admin:plan-changed', load);
      window.removeEventListener('focus', load);
    };
  }, [userId, isSuperAdmin, updatePlan]);

  const own = known && known.userId === userId ? known : null;
  const teamPortal = isSuperAdmin ? true : own?.teamPortal ?? null;
  return { teamPortal, planReadFailed: !isSuperAdmin && own?.teamPortal === null, updatePlan };
}
