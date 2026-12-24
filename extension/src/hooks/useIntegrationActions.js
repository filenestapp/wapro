import { useCallback, useEffect, useState } from 'react';
import { integrationErrorText, integrationService } from '../services/integrationService';

/** The integration actions this person can run. `actions` is null until they are known. */
export const useIntegrationActions = (t, enabled = true) => {
  const [actions, setActions] = useState(null);
  const [problem, setProblem] = useState('');

  const load = useCallback(async (options) => {
    try {
      const list = await integrationService.listActions(options);
      setActions(list);
      setProblem('');
    } catch (err) {
      setProblem(integrationErrorText(err, t));
    }
  }, [t]);

  useEffect(() => {
    if (enabled) load({ fresh: true });
  }, [enabled, load]);

  const actionName = useCallback((id) => actions?.find((action) => action.id === id)?.name || '', [actions]);

  return { actions, problem, actionName };
};
