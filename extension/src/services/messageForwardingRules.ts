import { getCurrentDatabase } from '../utils/database';
import {
  normalizeMessageForwardRules,
  type MessageForwardRule,
} from './messageForwardingMatcher';

export const MESSAGE_FORWARD_RULES_STORAGE_KEY = 'messageForwardRules';

export {
  getMatchingForwardRules,
  messageMatchesForwardRule,
  normalizeMessageForwardRules,
  type ForwardableMessage,
  type MessageForwardRule,
} from './messageForwardingMatcher';

export async function loadMessageForwardRules(): Promise<MessageForwardRule[]> {
  try {
    const db = getCurrentDatabase();
    const rules = await db.messageForwardRules.toArray();
    return normalizeMessageForwardRules(rules).sort((a, b) => {
      const aTime = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
      const bTime = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
      return bTime - aTime;
    });
  } catch {
    return [];
  }
}

export async function saveMessageForwardRules(rules: MessageForwardRule[]): Promise<void> {
  const db = getCurrentDatabase();
  const now = new Date();
  const normalizedRules = normalizeMessageForwardRules(rules).map((rule) => ({
    ...rule,
    createdAt: rule.createdAt || now,
    updatedAt: now,
  }));

  await db.transaction('rw', db.messageForwardRules, async () => {
    await db.messageForwardRules.clear();
    if (normalizedRules.length > 0) {
      await db.messageForwardRules.bulkPut(normalizedRules);
    }
  });
}
