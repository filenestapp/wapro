export interface Plugin {
  id: string;
  name: string;
  icon?: string;
  position?: string;
  content?: any;
}

export interface PluginContent {
  name?: string;
  content?: any;
  link?: string;
  sync?: any;
}

interface Source {
  sync(pluginId: string, chatId: string): Promise<void>;
  isSyncing(pluginId: string, chatId: string): boolean;
  /** Everything of this chat goes, also the badges. */
  clear(): void;
  /** Asks again if this is the chat it knows. For another one it asks when the chat is there. */
  load(chatId: string): void;
  remove(pluginId: string): void;
}

let shown: { chatId: string; plugins: Plugin[] } | undefined;
let source: Source | undefined;
const listeners = new Set<() => void>();

/** What the plugins answered for the open chat. The strip shows it as badges, the open companion as cards. */
export const chatPlugins = {
  /** Undefined until they have answered. */
  get: (chatId: string): Plugin[] | undefined => (shown?.chatId === chatId ? shown.plugins : undefined),
  set(chatId: string, plugins: Plugin[]): void {
    shown = { chatId, plugins };
    listeners.forEach(listener => listener());
  },
  forget(): void {
    if (!shown) return;
    shown = undefined;
    listeners.forEach(listener => listener());
  },
  onChange(listener: () => void): void {
    listeners.add(listener);
  },
  connect(next: Source): void {
    source = next;
  },
  clear(): void {
    source?.clear();
    this.forget();
  },
  /** For another account the answers can be other ones. */
  reload(chatId: string): void {
    this.clear();
    source?.load(chatId);
  },
  /** What a plugin said goes when it is not used any more. */
  keep(chatId: string, pluginIds: string[]): void {
    const gone = (this.get(chatId) || []).filter(({ id }) => !pluginIds.includes(id));
    if (gone.length === 0) return;
    gone.forEach(({ id }) => source?.remove(id));
    this.set(chatId, this.get(chatId)!.filter(plugin => !gone.includes(plugin)));
  },
  sync: (pluginId: string, chatId: string): Promise<void> => source?.sync(pluginId, chatId) ?? Promise.reject(new Error('')),
  isSyncing: (pluginId: string, chatId: string): boolean => !!source?.isSyncing(pluginId, chatId),
};
