/** What the chat companion beside a WhatsApp chat shows. The panel owns the data, the WhatsApp page only draws it. */
export interface CompanionTag {
  name: string;
  color?: string;
}

export interface CompanionData {
  contactId: string;
  name: string;
  phone: string;
  tags: CompanionTag[];
  notes: string;
  /** All tags of the account, for the suggestions. */
  knownTags: CompanionTag[];
  /** The page sends it back with every change. */
  session: string;
  /** Typed and not saved, because the window closed or the note was changed elsewhere. */
  leftNote?: string;
}

/** One change of a person. Tags are sent as a change, so two quick ones cannot undo each other. */
export interface CompanionChange {
  contactId: string;
  addTags?: string[];
  removeTag?: string;
  notes?: string;
  /** Saves the note only if the stored one is one of these. Otherwise the person is asked, see `leftNote`. */
  ifNotes?: string[];
  session?: string;
}

/** What is typed, before it is saved. Without a text the kept one is not needed any more. */
export interface CompanionDraft {
  contactId: string;
  text?: string;
  /** It is about `leftNote`. */
  left?: boolean;
  session?: string;
}

/** Without the right to open the contacts there is no companion. In a new session the page starts again. */
export type CompanionRefusal = 'NO_ACCESS' | 'NO_PERMISSION' | 'OTHER_SESSION' | 'NOTE_CHANGED';

export type CompanionAnswer<T = unknown> = { success: true } & T | { success: false; error?: string; code?: string };
