import { useSyncExternalStore } from 'react';
import { CHATS_KNOWN_EVENT, areChatsKnown } from '../services/chatsKnown';

const subscribe = (onChange) => {
  window.addEventListener(CHATS_KNOWN_EVENT, onChange);
  return () => window.removeEventListener(CHATS_KNOWN_EVENT, onChange);
};

/** Whether WhatsApp has reported all chats. */
export const useChatsKnown = () => useSyncExternalStore(subscribe, areChatsKnown);
