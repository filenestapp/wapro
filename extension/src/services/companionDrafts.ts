import { getCurrentDatabase } from '../utils/database';

/** A setting that stays on this device. */
export const COMPANION_DRAFTS_KEY = 'companionDrafts';

/** What somebody types in the chat companion, until it is saved. */
interface Drafts {
  typing: Record<string, string>;
  /** Not saved: the window closed, or the note was changed elsewhere. The person decides. */
  left: Record<string, string>;
}

const empty = (): Drafts => ({ typing: {}, left: {} });

/** The drafts in the open database. */
export const readDrafts = async (): Promise<Drafts> =>
  ((await getCurrentDatabase().settings.get(COMPANION_DRAFTS_KEY))?.value as Drafts | undefined) ?? empty();

async function change(edit: (drafts: Drafts) => void): Promise<void> {
  const { settings } = getCurrentDatabase();
  await settings.db.transaction('rw', settings, async () => {
    const drafts = await readDrafts();
    edit(drafts);
    if (Object.keys(drafts.typing).length + Object.keys(drafts.left).length) {
      await settings.put({ key: COMPANION_DRAFTS_KEY, value: drafts, updatedAt: new Date() } as any);
    } else {
      await settings.delete(COMPANION_DRAFTS_KEY);
    }
  });
}

/** Whole lines, because "no" in "not interested" is another note. */
const hasLines = (text: string, lines: string): boolean => `\n${text}\n`.includes(`\n${lines}\n`);

/** The same text is not kept twice, also when more was typed after it. */
function leave(left: Drafts['left'], contactId: string, text: string): void {
  const [before, now] = [left[contactId]?.trim(), text.trim()];
  if (!now || (before && hasLines(before, now))) return;
  left[contactId] = !before || now.startsWith(before) || hasLines(now, before) ? text : `${left[contactId]}\n${text}`;
}

export const keepDraft = (contactId: string, text: string) => change(({ typing }) => { typing[contactId] = text; });

/** This text is stored. What was typed since stays. */
export const removeDraft = (contactId: string, stored: string) => change(drafts => {
  for (const texts of [drafts.typing, drafts.left]) {
    if (texts[contactId]?.trim() === stored.trim()) delete texts[contactId];
  }
});

export const leaveDraft = (contactId: string, text: string) => change(({ typing, left }) => {
  if (typing[contactId] === text) delete typing[contactId];
  leave(left, contactId, text);
});

/** Nobody goes on typing these. */
export const leaveAllDrafts = () => change(({ typing, left }) => {
  for (const [contactId, text] of Object.entries(typing)) {
    delete typing[contactId];
    leave(left, contactId, text);
  }
});

/** The person has used or thrown away what was left. */
export const discardLeft = (contactId: string) => change(({ left }) => { delete left[contactId]; });

export const discardDraft = (contactId: string) => change(({ typing }) => { delete typing[contactId]; });
