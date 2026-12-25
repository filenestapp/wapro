import { useSyncExternalStore } from 'react';
import { ACCESS_EVENT, getConnection, getCover } from '../services/access';

const subscribe = (onChange) => {
  window.addEventListener(ACCESS_EVENT, onChange);
  return () => window.removeEventListener(ACCESS_EVENT, onChange);
};

/** Why the panel shows one page instead of its content, or null. */
export const useCover = () => useSyncExternalStore(subscribe, getCover);

/** How far the signed-in account is with the open number. */
export const useConnection = () => useSyncExternalStore(subscribe, getConnection);
