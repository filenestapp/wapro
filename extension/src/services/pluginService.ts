/**
 * Plugin Service - manages plugin CRUD operations using dataProvider pattern
 */

import { debugLogger } from '../utils/debug';
import type { PluginFormData, DbPlugin, ApiResponse } from '../types/whatsapp';
import { getDataProvider } from './dataProvider';
import { webhookService} from './webhookService';

/**
 * Convert PluginFormData to create payload
 */
function toCreatePayload(data: PluginFormData): any {
  return {
    name: data.name,
    icon: data.icon || 'Puzzle',
    webhookUrl: data.webhookUrl,
    credentialId: data.credentialId,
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
  if (data.webhookUrl !== undefined) payload.webhookUrl = data.webhookUrl;
  if (data.credentialId !== undefined) payload.credentialId = data.credentialId;
  if (data.scope !== undefined) payload.scope = data.scope;
  if (data.position !== undefined) payload.position = data.position;
  if (data.enabled !== undefined) payload.enabled = data.enabled;

  return payload;
}

class PluginService {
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

  /**
   * Call plugin webhook to get content
   * Uses the common webhook service for authentication and error handling
   */
  async callPluginWebhook(
    plugin: DbPlugin,
    contactId?: string,
    options?: { suppressErrorToast?: boolean }
  ): Promise<
    {
      name: string;
      content: string;
      link?: string;
      sync?: any

    }> {
    try {
      // Build URL with contactId as query parameter if provided
      let url = plugin.webhookUrl;
      if (contactId) {
        const separator = url.includes('?') ? '&' : '?';
        url = `${url}${separator}contactId=${encodeURIComponent(contactId)}`;
        // A chat with a hidden number has no phone in its ID. Only WA Pro's own endpoints get the known one.
        if (contactId.endsWith('@lid') && plugin.webhookUrl.startsWith('/')) {
          const phone = (await getDataProvider().contacts.get(contactId).catch(() => null))?.contactInfo?.phone;
          if (phone) url += `&phone=${encodeURIComponent(phone)}`;
        }
      }

      // Call webhook using the common webhook service with GET method
      const result: ApiResponse<any> = await webhookService.callWebhook({
        url,
        method: 'GET',
        credentialId: plugin.credentialId,
        suppressErrorToast: options?.suppressErrorToast,
      });

      if (result.code) {
        throw new Error(result.message || 'Webhook call failed');
      }

      // Extract response data
      return {
        name: result.data.name || '',
        content: result.data.data || '',
        link: result.data.link,
        sync: result.data.sync || null,
      };
    } catch (error) {
      debugLogger.error('[Plugin Service] Failed to call webhook:', error);
      throw error;
    }
  }

  /**
   * Sync contact and user data to plugin webhook
   * @param pluginId - Plugin ID to sync to
   * @param chatId - Chat ID for the contact
   * @param contactInfo - Contact information to sync
   * @param currentUser - Current user information to sync
   * @returns Promise with sync response
   */
  async syncToPlugin(
    pluginId: string,
    chatId: string,
    contactInfo: any,
    currentUser: any
  ): Promise<any> {
    try {
      debugLogger.log('[Plugin Service] Syncing data to plugin, pluginId:', pluginId, 'chatId:', chatId);

      // Get plugin details
      const plugin = await this.getPlugin(pluginId);
      if (!plugin) {
        throw new Error('Plugin not found');
      }

      // Prepare sync data
      const syncData = {
        type: 'sync',
        contact: contactInfo,
        user: currentUser,
        timestamp: new Date().toISOString()
      };

      debugLogger.log('[Plugin Service] Sending sync data:', syncData);

      // POST to plugin webhook with sync data
      const syncResponse = await webhookService.callWebhook({
        url: plugin.webhookUrl,
        method: 'POST',
        credentialId: plugin.credentialId,
        body: syncData,
        suppressErrorToast: true, // the Sync button shows the reason
      });
      if (syncResponse.code) {
        throw new Error(syncResponse.message || 'Sync failed');
      }

      debugLogger.log('[Plugin Service] Sync completed, response:', syncResponse);

      return syncResponse;
    } catch (error) {
      debugLogger.error('[Plugin Service] Failed to sync data to plugin:', error);
      throw error;
    }
  }
}

export const pluginService = new PluginService();
