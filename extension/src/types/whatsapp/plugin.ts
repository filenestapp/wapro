/**
 * Plugin type definitions
 */

export type PluginScope = 'all' | 'individual' | 'group';

export type PluginPosition = 'right-of-name' | 'below-name';

export interface PluginWebhookResponse {
  name: string;
  content: string; // HTML or JSON
  link?: string;
}

export interface PluginFormData {
  name: string;
  icon: string;
  webhookUrl: string;
  credentialId?: string;
  scope: PluginScope;
  position: PluginPosition;
  enabled: boolean;
}
