import { useEffect, useState } from 'react';
import { useChatsKnown } from '../../../hooks/useChatsKnown';
import { authService } from '../../../services/authService';
import { isOffline } from '../../../services/campaignResults';

/** The present time while flows for everybody only wait for the chats, otherwise 0: signed out or offline they do not run then either. */
const readTime = () => (isOffline() || !authService.isAuthenticated() || authService.isWaitingForNumber() ? 0 : Date.now());

/** Flows that are due until then wait for the chats. It goes on by itself, since a flow can become due while the page is open. */
export const useWaitingForChats = () => {
  const chatsKnown = useChatsKnown();
  const [time, setTime] = useState(readTime);
  useEffect(() => {
    if (chatsKnown) return undefined;
    setTime(readTime());
    const timer = setInterval(() => setTime(readTime()), 10_000);
    return () => clearInterval(timer);
  }, [chatsKnown]);
  return chatsKnown ? 0 : time;
};
