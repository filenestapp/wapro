import { sameName } from '../../../src/services/tagLinks/compare';

/** The labels of a WhatsApp account as the panel sees them. All devices of the number share it. */
export class FakeWhatsApp {
  chats = new Set<string>();
  lists = new Map<string, { name: string; chats: Set<string>; isPreset?: boolean }>();
  removedChats: Record<string, number> = {};
  linked: Record<string, string> = {};
  page = 'first';
  requests: Array<{ type: string; payload: any }> = [];
  isLoaded = true;
  isEditable = true;
  hasLabels = true;
  refusal: string | null = null;
  /** Says yes and does nothing. */
  isDeaf = false;
  /** Does not answer these requests at all. */
  silent: string[] = [];
  /** Runs before each answer. */
  before: (type: string) => void | Promise<void> = () => {};
  private nextId = 1;

  add(name: string, chats: string[] = [], id = String(this.nextId++)): string {
    this.lists.set(id, { name, chats: new Set(chats) });
    return id;
  }

  members = (id: string): string[] => [...this.lists.get(id)!.chats].sort();
  writes = () => this.requests.filter(({ type }) => type !== 'GET_LISTS' && type !== 'GET_LIST_NAME');

  request = async (type: string, payload: any = {}): Promise<any> => {
    this.requests.push({ type, payload: structuredClone(payload) });
    await this.before(type);
    if (this.silent.includes(type)) throw new Error('Request timeout');
    const answer = this.answer(type, payload);
    // Like whatsapp.ts: a refusal is an error too.
    if (answer?.error) throw Object.assign(new Error(answer.error), { answered: true });
    return answer;
  };

  private answer(type: string, payload: any): any {
    if (type === 'GET_LIST_NAME') return this.lists.get(payload.listId)?.name ?? null;
    if (type === 'GET_LISTS') {
      if (!this.isLoaded) return null;
      return {
        readAt: Date.now(),
        isEditable: this.isEditable,
        hasLabels: this.hasLabels,
        chatIds: [...this.chats],
        removedChats: { ...this.removedChats },
        linked: { ...this.linked },
        page: this.page,
        lists: [...this.lists].map(([id, { name, chats, isPreset = false }]) => ({ id, name, isPreset, storedChats: [...chats].sort(), chats: [...chats].filter(chat => this.chats.has(chat)) })),
      };
    }
    if (this.refusal) return { error: this.refusal };
    const list = this.lists.get(payload.listId);
    if (type === 'CREATE_LIST') return { id: this.add(payload.name) };
    if (type === 'DELETE_LIST') {
      const expected = payload.requested;
      if (!list || (expected && (!sameName(list.name, expected.name) ||
        JSON.stringify(this.members(payload.listId)) !== JSON.stringify(expected.chats)))) return { unknown: true };
      this.lists.delete(payload.listId);
      return {};
    }
    if (!list) return { error: 'list_not_found' };
    if (type === 'RENAME_LIST') {
      if (this.isDeaf) return { error: 'not_renamed' };
      list.name = payload.name;
      return {};
    }
    if (type !== 'CHANGE_LIST') throw new Error(`Unknown request ${type}`);
    if (this.isDeaf) return { changed: [] };
    payload.add.forEach((chat: string) => list.chats.add(chat));
    payload.remove.forEach((chat: string) => list.chats.delete(chat));
    return { changed: [...payload.add, ...payload.remove] };
  }
}
