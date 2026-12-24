/**
 * Plugin Service - manages plugin CRUD operations using dataProvider pattern
 */

import { debugLogger } from '../utils/debug';
import type { PluginFormData, DbPlugin, WAContact } from '../types/whatsapp';
import { getDataProvider } from './dataProvider';
import { APIError } from './apiClient';
import { buildActionInput } from './integrationInput';
import { integrationErrorText, integrationService } from './integrationService';

/** The page waits 10 seconds for its cards. */
const CARD_TIMEOUT_MS = 9_000;
/** One less than the runs the server allows a user at once, so a Flow or Sync can still start. */
const MAX_CARD_RUNS = 4;

type GetUser = () => Promise<WAContact | null>;

/** What the page shows for a plugin. */
export interface PluginCard {
  name: string;
  content: unknown;
  link: string;
  sync: boolean;
}

/** Only web links are opened from a card. */
const webLink = (value: unknown): string => (typeof value === 'string' && /^https?:\/\//i.test(value.trim()) ? value.trim() : '');

/** Shows `name`, `data` and `link` of an answer. Without `data` the other fields are the content. */
export function pluginCard(output: unknown, sync: boolean): PluginCard {
  if (typeof output !== 'object' || output === null || Array.isArray(output)) {
    return { name: '', content: output ?? '', link: '', sync };
  }
  const { name, link, ...rest } = output as Record<string, unknown>;
  const content = 'data' in rest ? rest.data ?? '' : Object.keys(rest).length > 0 ? rest : '';
  return { name: typeof name === 'string' || typeof name === 'number' ? String(name) : '', content, link: webLink(link), sync };
}

/**
 * Convert PluginFormData to create payload
 */
function toCreatePayload(data: PluginFormData): any {
  return {
    name: data.name,
    icon: data.icon || 'Puzzle',
    actionId: data.actionId,
    syncActionId: data.syncActionId || '',
    scope: data.scope || 'all',
    position: data.position || 'right-of-name',
    enabled: data.enabled ?? true,
  };
}

/**
 * Convert PluginFormData and partial updates to update payload
 */
function toUpdatePayload(data: Partial<PluginFormData>): any {
  const payload: any = {};

  if (data.name !== undefined) payload.name = data.name;
  if (data.icon !== undefined) payload.icon = data.icon;
  if (data.actionId !== undefined) payload.actionId = data.actionId;
  if (data.syncActionId !== undefined) payload.syncActionId = data.syncActionId;
  if (data.scope !== undefined) payload.scope = data.scope;
  if (data.position !== undefined) payload.position = data.position;
  if (data.enabled !== undefined) payload.enabled = data.enabled;

  return payload;
}

class PluginService {
  private cardRuns = 0;
  private waitingCards: (() => void)[] = [];

  /**
   * Get all plugins
   */
  async getPlugins(): Promise<DbPlugin[]> {
    try {
      const dataProvider = getDataProvider();
      return await dataProvider.plugins.list();
    } catch (error) {
      debugLogger.error('[Plugin Service] Failed to fetch plugins:', error);
      throw error;
    }
  }

  /**
   * Get a single plugin by ID
   */
  async getPlugin(id: string): Promise<DbPlugin | null> {
    try {
      const dataProvider = getDataProvider();
      return await dataProvider.plugins.get(id);
    } catch (error) {
      debugLogger.error('[Plugin Service] Failed to fetch plugin:', error);
      throw error;
    }
  }

  /**
   * Create a new plugin
   */
  async createPlugin(data: PluginFormData): Promise<DbPlugin> {
    try {
      const dataProvider = getDataProvider();
      const payload = toCreatePayload(data);
      return await dataProvider.plugins.create(payload);
    } catch (error) {
      debugLogger.error('[Plugin Service] Failed to create plugin:', error);
      throw error;
    }
  }

  /**
   * Update an existing plugin
   */
  async updatePlugin(id: string, data: Partial<PluginFormData>): Promise<DbPlugin> {
    try {
      const dataProvider = getDataProvider();
      const payload = toUpdatePayload(data);
      const dbPlugin = await dataProvider.plugins.update(id, payload);
      if (!dbPlugin) {
        throw new Error(`Plugin not found: ${id}`);
      }
      return dbPlugin;
    } catch (error) {
      debugLogger.error('[Plugin Service] Failed to update plugin:', error);
      throw error;
    }
  }

  /**
   * Delete a plugin
   */
  async deletePlugin(id: string): Promise<void> {
    try {
      const dataProvider = getDataProvider();
      await dataProvider.plugins.delete(id);
    } catch (error) {
      debugLogger.error('[Plugin Service] Failed to delete plugin:', error);
      throw error;
    }
  }

  /**
   * Toggle plugin enabled status
   */
  async togglePlugin(id: string, enabled: boolean): Promise<DbPlugin> {
    try {
      const dataProvider = getDataProvider();
      return await dataProvider.plugins.toggle(id, enabled);
    } catch (error) {
      debugLogger.error('[Plugin Service] Failed to toggle plugin:', error);
      throw error;
    }
  }

  private async runForChat(actionId: string, chatId: string, getUser: GetUser, card?: { late: boolean }): Promise<unknown> {
    const { inputs, kind } = await integrationService.getAction(actionId);
    if (card && kind !== 'read') throw new APIError('Not a read action', 400, 'CARD_ACTION_WRITES', null, false);
    const input = await buildActionInput(inputs, {
      chatId,
      getContact: (id) => getDataProvider().contacts.get(id),
      getSender: async () => null,
      getUser,
    });
    if (card?.late) return null;
    return (await integrationService.runAction(actionId, input)).output;
  }

  /** Starts a card's action once fewer than four run. One that is out of time by then is not started. */
  private async runCard(plugin: DbPlugin, chatId: string, getUser: GetUser, card: { late: boolean }): Promise<unknown> {
    if (this.cardRuns < MAX_CARD_RUNS) this.cardRuns++;
    else await new Promise<void>((resolve) => this.waitingCards.push(resolve));
    try {
      return card.late ? null : await this.runForChat(plugin.actionId, chatId, getUser, card);
    } finally {
      // The next card takes over the place, otherwise it becomes free.
      const next = this.waitingCards.shift();
      if (next) next();
      else this.cardRuns--;
    }
  }

  /**
   * The card of a plugin for a chat. If its action fails or takes too long, the card says why. It
   * loads whenever the chat opens, so an action that changes something in the external system is not run.
   */
  async loadCard(plugin: DbPlugin, chatId: string, getUser: GetUser, until = Date.now() + CARD_TIMEOUT_MS): Promise<PluginCard> {
    const sync = Boolean(plugin.syncActionId);
    const card = { late: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLate = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        card.late = true;
        reject(new APIError('Card took too long', 408, 'CARD_TIMEOUT', null, false));
      }, Math.max(0, until - Date.now()));
    });
    try {
      return pluginCard(await Promise.race([this.runCard(plugin, chatId, getUser, card), tooLate]), sync);
    } catch (error) {
      debugLogger.error('[Plugin Service] Action failed:', plugin.id, (error as { code?: unknown })?.code);
      return { name: '', content: integrationErrorText(error), link: '', sync };
    } finally {
      clearTimeout(timer);
    }
  }

  /** The cards of several plugins. Each one is ready or says why not before the page stops waiting. */
  loadCards(plugins: DbPlugin[], chatId: string, getUser: GetUser, asked = Date.now()): Promise<PluginCard[]> {
    return Promise.all(plugins.map((plugin) => this.loadCard(plugin, chatId, getUser, asked + CARD_TIMEOUT_MS)));
  }

  /** Runs the action behind the Sync button. Rejects with a text for the user. */
  async syncContact(pluginId: string, chatId: string, getUser: GetUser): Promise<void> {
    const plugin = await this.getPlugin(pluginId);
    try {
      await this.runForChat(plugin?.syncActionId ?? '', chatId, getUser);
    } catch (error) {
      debugLogger.error('[Plugin Service] Sync failed:', pluginId, (error as { code?: unknown })?.code);
      throw new Error(integrationErrorText(error));
    }
  }
}

export const pluginService = new PluginService();
