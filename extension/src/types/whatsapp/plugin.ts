/**
 * Plugin type definitions
 */

export type PluginScope = 'all' | 'individual' | 'group';

export type PluginPosition = 'right-of-name' | 'below-name';

export interface PluginFormData {
  name: string;
  icon: string;
  /** The integration action that fills the card. */
  actionId: string;
  /** The integration action behind the Sync button, if any. */
  syncActionId?: string;
  scope: PluginScope;
  position: PluginPosition;
  enabled: boolean;
}
