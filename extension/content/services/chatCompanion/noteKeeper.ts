export type NoteState = 'saved' | 'typing' | 'saving' | 'failed';

interface Note {
  text: string;
  state: NoteState;
  /** What the panel can have stored: the note as it was before, and what was sent since. */
  stored: string[];
  /** A save has failed, and none has worked since. */
  failed?: boolean;
  /** Typed while this one was being saved. */
  after?: Note;
  timer?: ReturnType<typeof setTimeout>;
}

export const NOTE_PAUSE_MS = 800;

/**
 * Saves notes a moment after the last key. Each text stays with the customer it was typed for,
 * so changing the chat cannot move it to somebody else. A text that was not saved is kept.
 */
export class NoteKeeper {
  private notes = new Map<string, Note>();

  constructor(
    /** `stored` after a failed save: the note can have been changed since. */
    private save: (contactId: string, text: string, stored?: string[]) => Promise<void>,
    private changed: (contactId: string, state: NoteState) => void,
    /** Told about every key. */
    private typed: (contactId: string, text: string) => void = () => undefined,
  ) {}

  /** The text that is not saved yet, if there is one. */
  unsaved(contactId: string): string | undefined {
    return this.notes.get(contactId)?.text;
  }

  hasUnsaved(): boolean {
    return this.notes.size > 0;
  }

  /** The panel has this text. The answer about it came late or never. */
  confirm(contactId: string, text: string): void {
    const note = this.notes.get(contactId);
    if (note?.state !== 'failed' || note.text.trim() !== text.trim()) return;
    this.notes.delete(contactId);
    this.changed(contactId, 'saved');
  }

  state(contactId: string): NoteState | undefined {
    return this.notes.get(contactId)?.state;
  }

  /** `before` is the stored note. */
  type(contactId: string, text: string, before: string): void {
    const note = this.notes.get(contactId);
    clearTimeout(note?.timer);
    const stored = note?.stored ?? [before];
    this.typed(contactId, text);
    const after = note?.state === 'saving' ? note : note?.after;
    this.set(contactId, { text, state: 'typing', stored, failed: note?.failed, after, timer: setTimeout(() => void this.flush(contactId), NOTE_PAUSE_MS) });
  }

  /** Saves now what was typed or has failed. */
  async flush(contactId: string): Promise<void> {
    const note = this.notes.get(contactId);
    if (!note || note.state === 'saving') return;
    clearTimeout(note.timer);
    const sent: Note = { text: note.text, state: 'saving', stored: [...note.stored, note.text], failed: note.failed, after: note.after };
    this.set(contactId, sent);
    let state: NoteState = 'saved';
    try {
      await this.save(contactId, sent.text, note.failed ? note.stored : undefined);
    } catch {
      state = 'failed';
    }
    sent.after = undefined;
    const now = this.notes.get(contactId);
    // Something newer was typed meanwhile, and it is saved by itself.
    if (now !== sent) {
      if (now?.after === sent) now.failed = state === 'failed';
      return;
    }
    if (state === 'failed') this.set(contactId, { ...sent, state, failed: true });
    else {
      this.notes.delete(contactId);
      this.changed(contactId, state);
    }
  }

  forget(contactId: string): void {
    clearTimeout(this.notes.get(contactId)?.timer);
    this.notes.delete(contactId);
  }

  /** The page starts again. */
  forgetAll(): void {
    this.notes.forEach(note => clearTimeout(note.timer));
    this.notes.clear();
  }

  private set(contactId: string, note: Note): void {
    this.notes.set(contactId, note);
    this.changed(contactId, note.state);
  }
}
