import { getCurrentDatabase, getDatabaseForUser } from '../utils/database';
import { debugLogger } from '../utils/debug';
import { authService } from './authService';
import { currentAccount, isAccount } from './currentAccount';

export const LAST_ACCOUNT_KEY = 'lastAccount';
/** Since when the panel does not work for its account, see missedCampaigns. */
export const LEFT_AT_KEY = 'leftAt';

/** Does nothing until the server has accepted the WhatsApp number of the current database for the one who is signed in. */
export async function rememberAccount(): Promise<void> {
  const account = currentAccount();
  const number = authService.getState().userAuth?.user?.externalId;
  if (!isAccount(account) || !number || getDatabaseForUser(number) !== getCurrentDatabase()) return;
  try {
    const { settings } = getCurrentDatabase();
    if ((await settings.get(LAST_ACCOUNT_KEY))?.value !== account) await settings.put({ key: LAST_ACCOUNT_KEY, value: account, updatedAt: new Date() });
  } catch (error) {
    debugLogger.warn('The account was not saved:', error);
  }
}

/** Who was signed in last with the WhatsApp number of the current database. */
export const lastAccount = async (): Promise<string | undefined> => (await getCurrentDatabase().settings.get(LAST_ACCOUNT_KEY))?.value;
