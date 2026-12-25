/** What the chat companion beside a WhatsApp chat shows. The panel owns the data, the WhatsApp page only draws it. */
export interface CompanionTag {
  name: string;
  color?: string;
}

/** An open to-do with the customer. */
export interface CompanionFollowUp {
  id: string;
  title: string;
  /** In milliseconds. */
  due?: number;
  /** It sends a message or runs a flow by itself when it is due. */
  automatic?: boolean;
}

/** Only what is filled in. */
export interface CompanionDetails {
  email?: string;
  language?: string;
  birthday?: string;
  /** In milliseconds. */
  contractEnd?: number;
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
  /** Missing without the right to see to-dos. */
  followUps?: CompanionFollowUp[];
  details?: CompanionDetails;
  /** The plugins that are switched on. */
  pluginIds?: string[];
  /** Blocked in WhatsApp. */
  blocked?: boolean;
}

export interface FollowUpChange {
  id: string;
  /** The page makes the ID, so that a reminder that is saved again after a late answer stays one. */
  isNew?: boolean;
  title?: string;
  due?: number;
  completed?: boolean;
}

/** One change of a person. Tags are sent as a change, so two quick ones cannot undo each other. */
export interface CompanionChange {
  contactId: string;
  addTags?: string[];
  removeTag?: string;
  notes?: string;
  /** Saves the note only if the stored one is one of these. Otherwise the person is asked, see `leftNote`. */
  ifNotes?: string[];
  followUp?: FollowUpChange;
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
