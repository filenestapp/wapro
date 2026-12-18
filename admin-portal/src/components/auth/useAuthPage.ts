import { useCallback, useEffect, useRef } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useLocale } from '../../contexts/LocaleContext';

// Shared by the signed-out pages:
// - leaving the page abandons its sign-in still in flight, so a late reply cannot sign the user
//   in or navigate after they moved on;
// - isMounted() gates navigation and messages after an await;
// - a language switch clears the page error, which was written in the previous language.
export const useAuthPage = (clearError: () => void) => {
  const { cancelPendingSignIn } = useAuth();
  const { locale } = useLocale();
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelPendingSignIn();
    };
  }, []);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    clearError();
  }, [locale]);

  return useCallback(() => mounted.current, []);
};
