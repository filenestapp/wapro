import { getCover, setCover } from './access';
import { accountOf } from './account';
import { saveLastAccount } from './accountDatabase';
import { mayReloadFor } from './auth/reloadOnce';
import { getOpenNumber, readSession } from './auth/sessionStore';
import { isDispatching } from './bulkDispatchSession';
import { pauseRunningCampaigns } from './campaignRun';
import { noteLeft } from './missedCampaigns';
import { debugLogger } from '../utils/debug';

const WAIT_FOR_ANSWER_MS = 5_000;
/** What one page leaves for the next one. The ids in it are only known in the open database. */
const HANDOVERS = ['bulkPreselectContactIds', 'selectedTemplateId', 'aiAnalysisSelectedContact', 'birthdayFilter', 'selectedTodoDate'];

let switching: Promise<void> | undefined;

/**
 * The account that is saved for the number has its own database, which a page opens only at its start. So the work here
 * is ended and the panel is loaded again. The panel is covered already.
 */
export function switchAccount(): Promise<void> {
  // Only the person can go on, see AccountCover.jsx.
  if (getCover() === 'NOT_SAVED') return Promise.resolve();
  switching ??= endAndReload().finally(() => { switching = undefined; });
  return switching;
}

async function endAndReload(): Promise<void> {
  // The result of a message that WhatsApp has got already still belongs here.
  const until = Date.now() + WAIT_FOR_ANSWER_MS;
  while (isDispatching() && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 100));
  await pauseRunningCampaigns().catch((error: unknown) => debugLogger.warn('The running campaigns were not paused:', error));
  await noteLeft();

  const number = getOpenNumber();
  const session = number && readSession(number);
  if (session) await saveLastAccount(number, accountOf(session));
  try {
    HANDOVERS.forEach(key => sessionStorage.removeItem(key));
  } catch { /* Storage unavailable. */ }
  if (!mayReloadFor(session ? accountOf(session) : '')) {
    // It was loaded for this account already, so another time does not help by itself. The person can try.
    setCover('CHANGED_ELSEWHERE');
    return;
  }
  window.location.reload();
}
