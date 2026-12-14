import { remoteDataProvider } from '../services/dataProviders/remoteProvider';
import { debugLogger } from '../utils/debug';
import { getIcon, getIconComponent, ICON_MAP_CONFIG } from './iconConfig';

class ActionsConfig {
  static DEFAULT_ACTIONS = [
    {
      name: 'copy',
      action: '',
      checked: 1,
      icon: 'Copy',
      label: 'frontend',
      description: 'Enable copy functionality'
    },
    {
      name: 'translate',
      action: '',
      checked: 1,
      icon: 'Languages',
      label: 'frontend',
      description: 'Enable translation functionality'
    },
    {
      name: 'email',
      action: '',
      checked: 0,
      icon: 'Mail',
      label: 'frontend',
      description: 'Enable email functionality'
    },
    {
      name: 'todo',
      action: '',
      checked: 1,
      icon: 'ListTodo',
      label: 'frontend',
      description: 'Add message to Todo list'
    }
  ];

  // Use the unified ICON_MAP from iconConfig
  static ICON_MAP = ICON_MAP_CONFIG;

  static getIconComponent(iconName) {
    return getIconComponent(iconName);
  }

  static getDefaultActions() {
    return [...this.DEFAULT_ACTIONS];
  }

  static getIconMap() {
    return { ...this.ICON_MAP };
  }

  /**
   * Get all actions that are checked by default (checked: 1)
   * @returns {Array} Array of checked actions with name, action, and checked fields
   */
  static getDefaultCheckedActions() {
    return this.DEFAULT_ACTIONS
      .filter(action => action.checked === 1)
      .map(({ name, action = '' }) => ({
        name,
        action,
        checked: 1
      }));
  }

  /**
   * Get actions from cloud or fallback to default actions
   * @returns {Promise<Array>} Array of actions from cloud
   */
  static async getActionsFromCloud() {
    try {
      const cloudActions = await remoteDataProvider.actions.list();
      if (cloudActions && cloudActions.length > 0) {
        return cloudActions.map(action => ({
          id: action.id,
          name: action.name,
          action: action.action,
          checked: action.checked,
          icon: action.icon,
          label: action.label,
          description: action.description,
          priority: action.priority
        }));
      }
    } catch (error) {
      debugLogger.warn('Failed to fetch actions from cloud, using defaults:', error);
    }

    // Fallback to default actions
    return this.getDefaultActions();
  }

  /**
   * Get default actions from cloud API
   * @returns {Promise<Array>} Array of default actions from cloud
   */
  static async getDefaultActionsFromCloud() {
    try {
      const defaultActions = await remoteDataProvider.actions.getDefaults();
      if (defaultActions && defaultActions.length > 0) {
        return defaultActions.map(action => ({
          id: action.id,
          name: action.name,
          action: action.action,
          checked: action.checked,
          icon: action.icon,
          label: action.label,
          description: action.description,
          priority: action.priority
        }));
      }
    } catch (error) {
      debugLogger.warn('Failed to fetch default actions from cloud:', error);
    }

    // Fallback to local default actions
    return this.getDefaultActions();
  }

  /**
   * Get icon component by name with fallback to Settings icon
   * @param {string} iconName - Name of the icon to get
   * @returns {React.ComponentType} - Icon component or Settings icon as fallback
   */
  

  static getIconNameByName(name, iconName) {
    const action = this.DEFAULT_ACTIONS.find(action => action.name === name);
    return getIcon(iconName || action?.icon || 'Settings');
  }
}

// Export ActionsConfig class methods
export const {
  DEFAULT_ACTIONS,
  ICON_MAP,
  getDefaultActions,
  getIconMap,
  getIconNameByName,
  getActionsFromCloud,
  getDefaultActionsFromCloud,
} = ActionsConfig;

// Re-export icon functions from iconConfig for convenience
export { getIconComponent, getIcon } from './iconConfig';

export default ActionsConfig;
