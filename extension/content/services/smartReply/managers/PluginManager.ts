import { Singleton } from '../../../utils/Singleton';
import { debugLogger } from '../../../utils/debug';
import { postMessageToWindow } from '../../../utils/utils';
import { IconManager } from './IconManager';
import { ChatStripUI } from '../../ui/ChatStripUI';
import { MainUI } from '../../ui/MainUI';

/**
 * Plugin data interface
 */
export interface Plugin {
  id: string;
  name: string;
  icon?: string;
  position?: string;
  content?: any;
}

/**
 * Plugin content interface
 */
export interface PluginContent {
  name?: string;
  content?: any;
  link?: string;
  sync?: any;
}

const SYNC_TIMEOUT_MS = 310000;

/**
 * PluginManager - Manages plugin display and functionality

Handles:
- Plugin display in chat contact list
- Plugin badge creation with icons
- Plugin tooltip with content display
- Plugin clearing and management
- Iframe communication for enabled plugins
*/
export class PluginManager extends Singleton<PluginManager> {
  private chatId: string = '';
  private displayVersion = 0;
  private openTooltips = new Map<string, AbortController>();
  private iconManager: IconManager;

  constructor() {
    super();
    this.iconManager = IconManager.getInstance();
  }

  /**
   * Initialize manager with chat context
   */
  initialize(chatId: string): void {
    this.chatId = chatId;
  }

  /**
   * Get enabled plugins from iframe via postMessage
   *
   * @returns Promise resolving to plugins data
   */
  async getEnabledPluginsFromIframe(): Promise<any> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        window.removeEventListener('message', handleMessage);
        reject(new Error('Timeout waiting for plugins data'));
      }, 10000);

      const requestId = postMessageToWindow({
        type: 'PLUGINS_REQUEST',
        payload: {
          chatId: this.chatId
        }
      });

      // Listen for response from iframe
      const handleMessage = (event: MessageEvent) => {
        if (event.data.type === 'PLUGINS_RESPONSE' && event.data.requestId === requestId) {
          clearTimeout(timeout);
          window.removeEventListener('message', handleMessage);
          resolve(event.data.payload || []);
        }
      };

      window.addEventListener('message', handleMessage);
    });
  }

  /**
   * Send a contact to a plugin through the panel. Rejects with the reason when the plugin did not
   * accept it. `signal` stops waiting for the answer.
   */
  private syncToPlugin(pluginId: string, chatId: string, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const mainUI = MainUI.getInstance();
      const panelWasReady = mainUI.getAppReady();
      const finish = (error?: Error) => {
        clearTimeout(timeout);
        window.removeEventListener('message', handleMessage);
        signal.removeEventListener('abort', handleAbort);
        if (error) reject(error);
        else resolve();
      };
      const handleAbort = () => finish(new Error('Closed.'));
      const handleMessage = (event: MessageEvent) => {
        const desktop = document.documentElement.dataset.waProDesktop === 'true';
        const panel = desktop ? window : mainUI.iframe?.contentWindow;
        if (!panel || event.source !== panel) return;
        const { type, payload } = event.data || {};
        // Only a panel that has just started sends its settings along with APP_READY.
        if (type === 'APP_READY' && payload?.btnConfig && panelWasReady) {
          finish(new Error('WA Pro restarted. Please try again.'));
        } else if (type === 'SYNC_TO_PLUGIN_RESPONSE' && event.data.requestId === requestId) {
          finish(payload?.success ? undefined : new Error(payload?.error || ''));
        }
      };
      // The panel itself gives up on a plugin after 5 minutes.
      const timeout = setTimeout(() => finish(new Error('No answer.')), SYNC_TIMEOUT_MS);
      window.addEventListener('message', handleMessage);
      signal.addEventListener('abort', handleAbort);
      const { requestId } = mainUI.sendToIframe({
        type: 'SYNC_TO_PLUGIN',
        payload: { pluginId, chatId }
      });
    });
  }

  /**
   * Remove a plugin's tooltip and stop what its Sync button was waiting for
   */
  private closeTooltip(pluginId: string): void {
    this.openTooltips.get(pluginId)?.abort();
    this.openTooltips.delete(pluginId);
    document.getElementById(`wa-plugin-tooltip-${pluginId}`)?.remove();
  }

  /**
   * Clear all plugin badges and tooltips from DOM
   */
  clearAllPlugins(): void {
    this.displayVersion++;
    try {
      document.querySelectorAll('.wa-plugin-badge').forEach(badge => badge.remove());
      // The container inside the WA Pro chat strip is kept; it is reused for the next chat.
      document.querySelectorAll('.wa-plugins-container').forEach(container => {
        if (!container.closest('.wa-pro-strip')) container.remove();
      });

      [...this.openTooltips.keys()].forEach(pluginId => this.closeTooltip(pluginId));
    } catch (error) {
      debugLogger.error('[Plugins] Error clearing plugins:', error);
    }
  }

  /**
   * Display plugins in chat contact list
   */
  async displayPluginsInChat(): Promise<void> {
    try {
      const displayVersion = ++this.displayVersion;
      // Get enabled plugins from iframe via postMessage
      const pluginsData = await this.getEnabledPluginsFromIframe();
      if (displayVersion !== this.displayVersion) return;
      const enabledPlugins = pluginsData?.enabledPlugins || [];

      if (enabledPlugins.length === 0) {
        debugLogger.log('[Plugins] No enabled plugins for this chat');
        return;
      }

      debugLogger.log(`[Plugins] Displaying ${enabledPlugins.length} plugins`, enabledPlugins.map((p: any) => ({
        id: p.id,
        name: p.name,
        hasContent: !!p.content,
        contentKeys: p.content ? Object.keys(p.content) : []
      })));

      // Display each plugin
      for (const plugin of enabledPlugins) {
        this.displaySinglePlugin(plugin);
      }
    } catch (error) {
      debugLogger.error('[Plugins] Error in displayPluginsInChat:', error);
    }
  }

  /**
   * Display a single plugin badge
   *
   * @param plugin - Plugin data
   */
  displaySinglePlugin(plugin: Plugin): void {
    try {
      // Inside the WA Pro chat strip when it is mounted; WhatsApp's own header stays untouched.
      const stripContainer = ChatStripUI.getInstance().getPluginContainer();
      // Determine position
      const position = stripContainer ? 'below-name' : (plugin.position || 'right-of-name');
      const mainHeader = document.querySelector('#main header');
      const nameSpan = position === 'right-of-name' || !mainHeader
        ? (mainHeader?.querySelector('[role="button"][data-tab="6"] span[dir="auto"]') ??
          mainHeader?.querySelector('span[dir="auto"]') ??
          document.querySelector('[role="button"][data-tab="6"] span[dir="auto"]'))
        : null;
      if (!nameSpan && (position === 'right-of-name' || !mainHeader)) {
        debugLogger.log('[Plugins] Plugin insertion point not found');
        return;
      }

      // Plugin content should already be included from iframe
      const pluginContent = plugin.content || null;

      debugLogger.log(`[Plugins] displaySinglePlugin: ${plugin.name}`, {
        position,
        hasContent: !!pluginContent,
        contentKeys: pluginContent ? Object.keys(pluginContent) : []
      });

      // Create badge content container
      const badge = document.createElement('span');
      badge.className = 'wa-plugin-badge wa-plugin-badge-' + plugin.id;

      // Store plugin name for tooltip use
      badge.setAttribute('data-plugin-name', plugin.name);

      // Create container for icon and text (must be inline-flex for proper alignment)
      const badgeContent = document.createElement('span');
      badgeContent.style.cssText = `
        display: inline-flex;
        align-items: center;
        gap: 3px;
      `;

      // Add plugin icon (using loadSVGIcon like ChatMessageObserverUI)
      const iconSpan = document.createElement('span');
      iconSpan.className = 'wa-plugin-icon';
      iconSpan.style.cssText = `
        width: 12px;
        height: 12px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      `;

      // Load icon based on resource type
      if (plugin.icon) {
        if (plugin.icon.startsWith('http://') || plugin.icon.startsWith('https://')) {
          // Remote HTTP resource - use img tag
          const iconImg = document.createElement('img');
          iconImg.src = plugin.icon;
          (iconImg as any).crossOrigin = 'anonymous';
          (iconImg as any).referrerPolicy = 'no-referrer';
          iconImg.style.cssText = `
            width: 12px;
            height: 12px;
            object-fit: contain;
          `;
          iconImg.onerror = () => {
            if (!iconImg.dataset.fallbackAttempted) {
              iconImg.dataset.fallbackAttempted = 'true';
              debugLogger.warn(`[Plugins] Failed to load remote icon from ${plugin.icon}, using default puzzle.svg`);
              // Load puzzle icon as fallback
              this.iconManager.loadSVGIcon('puzzle').then(svg => {
                iconSpan.innerHTML = svg;
                this.iconManager.setSVGDimensions(iconSpan, '12', '12');
              });
            }
          };
          iconSpan.appendChild(iconImg);
        } else {
          // Local asset resource - use loadSVGIcon
          const iconName = plugin.icon.toLowerCase();
          this.iconManager.loadSVGIcon(iconName).then(svgIcon => {
            iconSpan.innerHTML = svgIcon;
            this.iconManager.setSVGDimensions(iconSpan, '12', '12');
          }).catch(error => {
            debugLogger.warn(`[Plugins] Failed to load icon ${iconName}, using puzzle fallback`, error);
            this.iconManager.loadSVGIcon('puzzle').then(svg => {
              iconSpan.innerHTML = svg;
              this.iconManager.setSVGDimensions(iconSpan, '12', '12');
            });
          });
        }
      } else {
        // No icon specified, use default puzzle
        this.iconManager.loadSVGIcon('puzzle').then(svgIcon => {
          iconSpan.innerHTML = svgIcon;
          this.iconManager.setSVGDimensions(iconSpan, '12', '12');
        });
      }

      badgeContent.appendChild(iconSpan);

      // Add plugin name - use pluginContent.name if available, otherwise fallback to plugin.name
      const textSpan = document.createElement('span');
      const displayName = (pluginContent && pluginContent.name) ? pluginContent.name : plugin.name;
      textSpan.textContent = displayName;
      badgeContent.appendChild(textSpan);

      badge.appendChild(badgeContent);

      // Style the badge - match driver info badge exactly
      badge.style.cssText = `
        display: inline-block;
        padding: 2px 6px;
        font-size: 11px;
        font-weight: 500;
        border-radius: 4px;
        background: rgba(91, 59, 234, 0.15);
        color: #4A2BC9;
        white-space: nowrap;
        cursor: pointer;
        pointer-events: auto !important;
        z-index: 2147483647 !important;
        position: relative;
        touch-action: manipulation;
      `;

      // Add margin based on position
      if (position === 'right-of-name') {
        badge.style.marginLeft = '4px';
      }

      const tooltipId = `wa-plugin-tooltip-${plugin.id}`;

      // Add hover event
      debugLogger.log(`[Plugins] Adding mouseenter event listener to badge...`);
      badge.addEventListener('mouseenter', () => {
        debugLogger.log(`[Plugins] ===== Mouse enter detected on badge =====`);
        debugLogger.log(`[Plugins] Plugin name: ${plugin.name}, Plugin ID: ${plugin.id}`);

        badge.style.background = 'rgba(91, 59, 234, 0.25)';
        badge.style.transform = 'scale(1.05)';
        badge.style.transition = 'all 0.2s';

        // Always show tooltip (even if content is empty, it will show plugin name)
        debugLogger.log(`[Plugins] Calling showPluginTooltip...`);
        this.showPluginTooltip(badge, pluginContent || {}, plugin.id);
        debugLogger.log(`[Plugins] showPluginTooltip call completed`);
      });

      badge.addEventListener('mouseleave', () => {
        debugLogger.log(`[Plugins] Mouse leave detected on badge`);
        badge.style.background = 'rgba(91, 59, 234, 0.15)';
        badge.style.transform = 'scale(1)';
        badge.style.transition = 'all 0.2s';

        // Small delay before hiding to allow mouse to move to tooltip
        setTimeout(() => {
          const tooltip = document.getElementById(tooltipId);
          if (tooltip && !tooltip.matches(':hover')) {
            tooltip.remove();
          }
        }, 50);
      });

      debugLogger.log(`[Plugins] Event listeners added successfully`);

      // Test: Add click event to verify badge can receive events
      badge.addEventListener('click', (e) => {
        debugLogger.log(`[Plugins] ===== Click event detected on badge =====`, e);
        e.stopPropagation();
        e.preventDefault();
      });

      badge.addEventListener('mouseleave', () => {
        badge.style.background = 'rgba(91, 59, 234, 0.15)';
        badge.style.transform = 'scale(1)';
        badge.style.transition = 'all 0.2s';

        // Small delay before hiding to allow mouse to move to tooltip
        setTimeout(() => {
          const tooltip = document.getElementById(tooltipId);
          if (tooltip && !tooltip.matches(':hover')) {
            tooltip.remove();
          }
        }, 50);
      });

      // Add mouseover event for more aggressive detection
      badge.addEventListener('mouseover', () => {
        debugLogger.log(`[Plugins] ===== Mouseover event detected on badge =====`);
      });

      // Add click event to test if badge receives any events
      badge.addEventListener('click', (e) => {
        debugLogger.log(`[Plugins] ===== Click event detected on badge =====`);
        debugLogger.log(`[Plugins] Badge element:`, badge);
        debugLogger.log(`[Plugins] Event:`, e);
        e.stopPropagation();
        e.preventDefault();
      });

      // Insert plugin badge based on position
      if (position === 'right-of-name') {
        // Insert after name span (inline display)
        nameSpan?.after(badge);
        debugLogger.log(`[Plugins] Badge inserted after name span (right-of-name)`);
      } else {
        // For below-name position, use the strip's container, or create one below the header
        if (stripContainer) {
          stripContainer.appendChild(badge);
        } else if (mainHeader) {
          // Look for existing plugins container
          let pluginsContainer = mainHeader.parentNode?.querySelector('.wa-plugins-container') as HTMLElement;

          if (!pluginsContainer) {
            // Create container for below-name plugins
            pluginsContainer = document.createElement('div');
            pluginsContainer.className = 'wa-plugins-container';
            pluginsContainer.style.cssText = `
              display: flex;
              gap: 4px;
              align-items: center;
              flex-wrap: wrap;
              margin-top: 4px;
              pointer-events: auto;
              position: relative;
              z-index: 9999;
            `;

            // Insert after header
            if (mainHeader.parentNode) {
              mainHeader.parentNode.insertBefore(pluginsContainer, mainHeader.nextSibling);
            }
            debugLogger.log(`[Plugins] Created and inserted plugins container`);
          }

          // Append plugin badge to container
          pluginsContainer.appendChild(badge);
          debugLogger.log(`[Plugins] Badge appended to plugins container (below-name)`);
        } else {
          // Fallback: insert after name span's parent
          const nameParent = nameSpan?.parentElement;
          if (nameParent && nameParent.parentElement && nameParent.parentElement.parentElement) {
            nameParent.parentElement.parentElement.appendChild(badge);
            debugLogger.log(`[Plugins] Badge appended to name parent (fallback)`);
          }
        }
      }

      // Verify badge is in DOM
      debugLogger.log(`[Plugins] Badge verification:`, {
        inDOM: document.body.contains(badge),
        className: badge.className,
        hasEvents: badge.addEventListener !== undefined,
        position: badge.getBoundingClientRect()
      });

      debugLogger.log(`[Plugins] ===== Plugin display complete =====`);
    } catch (error) {
      debugLogger.error(`[Plugins] Error displaying plugin ${plugin.name}:`, error);
    }
  }

  /**
   * Show plugin tooltip with content
   *
   * @param badge - Badge element
   * @param content - Plugin content data
   * @param pluginId - Plugin ID
   */
  showPluginTooltip(
    badge: HTMLElement,
    content: PluginContent,
    pluginId: string
  ): void {
    try {
      debugLogger.log(`[Plugins] ===== showPluginTooltip START =====`);
      debugLogger.log(`[Plugins] Plugin ID: ${pluginId}`);
      debugLogger.log(`[Plugins] Badge element:`, badge);

      // Remove existing tooltip with same ID if it exists
      this.closeTooltip(pluginId);
      const chatId = this.chatId;
      const closed = new AbortController();
      this.openTooltips.set(pluginId, closed);

      // Detect dark mode
      const isDarkMode = document.body.classList.contains('dark') ||
        document.documentElement.classList.contains('dark');

      // Get badge position for fixed positioning
      const badgeRect = badge.getBoundingClientRect();
      debugLogger.log(`[Plugins] Badge position:`, {
        top: badgeRect.top,
        left: badgeRect.left,
        bottom: badgeRect.bottom,
        right: badgeRect.right,
        width: badgeRect.width,
        height: badgeRect.height
      });

      const tooltip = document.createElement('div');
      tooltip.id = `wa-plugin-tooltip-${pluginId}`;
      tooltip.className = 'wa-plugin-tooltip wa-plugin-tooltip-' + pluginId;

      tooltip.style.cssText = `
        position: fixed;
        top: ${badgeRect.bottom + 8}px;
        left: ${badgeRect.left}px;
        min-width: 280px;
        max-width: 400px;
        background: ${isDarkMode ? '#2a2a2a' : 'white'};
        border-radius: 8px;
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.15);
        padding: 12px;
        z-index: 999999;
        font-size: 12px;
        border: 1px solid ${isDarkMode ? '#3a3a3a' : '#e0e0e0'};
        color: ${isDarkMode ? '#e9e9e9' : '#333'};
        visibility: visible;
        opacity: 1;
        display: block;
      `;

      debugLogger.log(`[Plugins] Tooltip element created, ID: ${tooltip.id}`);

      // Content container
      const contentDiv = document.createElement('div');
      contentDiv.style.cssText = `
        margin-bottom: 10px;
        max-height: 300px;
        overflow-y: auto;
        color: ${isDarkMode ? '#e9e9e9' : '#333'};
        white-space: pre-wrap;
        word-wrap: break-word;
      `;

      // Determine display name: content.name takes priority over plugin name
      const pluginName = badge.getAttribute('data-plugin-name') || pluginId;
      const displayName = content?.name && content.name.trim() !== ''
        ? content.name
        : pluginName;

      // Handle content display
      if (content && content.content) {
        let jsonData;

        // Check if content is already an object
        if (typeof content.content === 'object') {
          jsonData = content.content;
        } else if (typeof content.content === 'string' && content.content.trim() !== '') {
          // Try to parse as JSON string
          try {
            jsonData = JSON.parse(content.content.trim());
          } catch (e) {
            debugLogger.error('[SmartReplyButtonsUI] Failed to parse content as JSON:', e);
          }
        }

        // Process JSON data if available
        if (jsonData) {
          // Display JSON as key-value list
          const ul = document.createElement('ul');
          ul.style.cssText = `
            margin: 0;
            padding-left: 20px;
            list-style: disc;
          `;

          // Recursively process JSON data
          const processJsonData = (obj: any, parentUl: HTMLElement) => {
            if (typeof obj === 'object' && obj !== null) {
              if (Array.isArray(obj)) {
                // Handle array
                obj.forEach((item, index) => {
                  const li = document.createElement('li');
                  li.style.cssText = `
                    padding: 4px 0;
                    border-bottom: 1px solid ${isDarkMode ? '#3a3a3a' : '#f0f0f0'};
                  `;

                  // Create container for array index + value + copy button
                  const itemContainer = document.createElement('span');
                  itemContainer.style.cssText = `
                    display: inline-flex;
                    align-items: center;
                    gap: 6px;
                  `;

                  const indexSpan = document.createElement('span');
                  indexSpan.textContent = `[${index}]`;
                  indexSpan.style.fontWeight = 'bold';
                  indexSpan.style.color = isDarkMode ? '#4AA3F0' : '#007AFF';
                  itemContainer.appendChild(indexSpan);

                  if (typeof item === 'object' && item !== null) {
                    parentUl.appendChild(li);
                    li.appendChild(itemContainer);

                    const childUl = document.createElement('ul');
                    childUl.style.cssText = `
                      margin: 4px 0 0 0;
                      padding-left: 20px;
                      list-style: circle;
                    `;
                    li.appendChild(childUl);
                    processJsonData(item, childUl);
                  } else {
                    // Primitive value in array
                    const valueSpan = document.createElement('span');
                    valueSpan.textContent = `: ${String(item)}`;
                    itemContainer.appendChild(valueSpan);

                    // Add copy button
                    const copyButton = this.createCopyButton(String(item), isDarkMode);
                    itemContainer.appendChild(copyButton);
                    li.appendChild(itemContainer);
                    parentUl.appendChild(li);
                  }
                });
              } else {
                // Handle object
                Object.entries(obj).forEach(([key, value]) => {
                  const li = document.createElement('li');
                  li.style.cssText = `
                    padding: 4px 0;
                    border-bottom: 1px solid ${isDarkMode ? '#3a3a3a' : '#f0f0f0'};
                  `;

                  // Create key-value pair
                  const keySpan = document.createElement('strong');
                  keySpan.textContent = `${key}: `;
                  keySpan.style.color = isDarkMode ? '#4AA3F0' : '#007AFF';
                  li.appendChild(keySpan);

                  if (typeof value === 'object' && value !== null) {
                    // Nested object - create child list
                    const childUl = document.createElement('ul');
                    childUl.style.cssText = `
                      margin: 4px 0 0 0;
                      padding-left: 20px;
                      list-style: circle;
                    `;
                    li.appendChild(childUl);
                    processJsonData(value, childUl);
                  } else {
                    // Primitive value - create container for value + copy button
                    const valueContainer = document.createElement('span');
                    valueContainer.style.cssText = `
                      display: inline-flex;
                      align-items: center;
                      gap: 6px;
                    `;

                    const valueSpan = document.createElement('span');
                    valueSpan.textContent = String(value);
                    valueContainer.appendChild(valueSpan);

                    // Add copy button for the value
                    const copyButton = this.createCopyButton(String(value), isDarkMode);
                    valueContainer.appendChild(copyButton);
                    li.appendChild(valueContainer);
                  }

                  parentUl.appendChild(li);
                });
              }
            }
          };

          processJsonData(jsonData, ul);
          contentDiv.appendChild(ul);

          debugLogger.log(`[Plugins] Content parsed as JSON, displayed as list`);
        } else {
          // Not JSON or empty, display as plain text only (security: no innerHTML to prevent XSS)
          if (typeof content.content === 'string') {
            const contentText = content.content;
            // Always use textContent for security (prevents XSS attacks)
            // This safely handles both plain text and HTML-like content
            contentDiv.textContent = contentText;
            debugLogger.log(`[Plugins] Content displayed as text (safe)`);
          } else {
            // content is not a string and not a valid object
            contentDiv.textContent = 'Invalid content format';
            debugLogger.log(`[Plugins] Invalid content format`);
          }
        }
      } else {
        // No content, show placeholder
        contentDiv.textContent = 'No content available';
        debugLogger.log(`[Plugins] No content to display`);
      }

      tooltip.appendChild(contentDiv);

      // Add "View More" link if link is available (show even when no content available)
      if (content && content.link && content.link.trim() !== '') {
        const linkContainer = document.createElement('div');
        linkContainer.style.cssText = `
          border-top: 1px solid ${isDarkMode ? '#3a3a3a' : '#e0e0e0'};
          padding-top: 8px;
          margin-top: 8px;
          display: flex;
          align-items: center;
          gap: 12px;
        `;

        const detailsLink = document.createElement('a');
        detailsLink.textContent = `View More →`;
        detailsLink.href = content.link;
        detailsLink.target = '_blank';
        detailsLink.rel = 'noopener noreferrer';
        detailsLink.style.cssText = `
          color: ${isDarkMode ? '#4AA3F0' : '#007AFF'};
          text-decoration: none;
          font-weight: 500;
          display: inline-flex;
          align-items: center;
          gap: 4px;
        `;

        detailsLink.addEventListener('mouseenter', () => {
          detailsLink.style.textDecoration = 'underline';
        });

        detailsLink.addEventListener('mouseleave', () => {
          detailsLink.style.textDecoration = 'none';
        });

        linkContainer.appendChild(detailsLink);

        // Add copy button for text content (including "0")
        if (content.content && typeof content.content === 'string') {
          const copyButton = document.createElement('button');
          copyButton.textContent = '📋 Copy';
          copyButton.style.cssText = `
            background: ${isDarkMode ? '#3a3a3a' : '#f0f0f0'};
            border: 1px solid ${isDarkMode ? '#4a4a4a' : '#d0d0d0'};
            color: ${isDarkMode ? '#e9e9e9' : '#333'};
            padding: 4px 10px;
            border-radius: 4px;
            cursor: pointer;
            font-size: 11px;
            font-weight: 500;
            transition: all 0.2s;
          `;

          copyButton.addEventListener('mouseenter', () => {
            copyButton.style.background = isDarkMode ? '#4a4a4a' : '#e0e0e0';
          });

          copyButton.addEventListener('mouseleave', () => {
            copyButton.style.background = isDarkMode ? '#3a3a3a' : '#f0f0f0';
          });

          copyButton.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(content.content);
              copyButton.textContent = '✓ Copied!';
              copyButton.style.background = isDarkMode ? '#2d5a2d' : '#90EE90';
              copyButton.style.color = isDarkMode ? '#e9e9e9' : '#333';
              setTimeout(() => {
                copyButton.textContent = '📋 Copy';
                copyButton.style.background = isDarkMode ? '#3a3a3a' : '#f0f0f0';
                copyButton.style.color = isDarkMode ? '#e9e9e9' : '#333';
              }, 2000);
              debugLogger.log(`[Plugins] Content copied to clipboard`);
            } catch (error) {
              debugLogger.error('[Plugins] Failed to copy content:', error);
            }
          });

          linkContainer.appendChild(copyButton);
          debugLogger.log(`[Plugins] Added copy button for text content`);
        }

        // Add sync button if content.sync exists
        if (content && content.sync) {
          const syncButton = document.createElement('button');
          syncButton.textContent = '🔄 Sync';
          syncButton.style.cssText = `
            background: ${isDarkMode ? '#3a3a3a' : '#f0f0f0'};
            border: 1px solid ${isDarkMode ? '#4a4a4a' : '#d0d0d0'};
            color: ${isDarkMode ? '#e9e9e9' : '#333'};
            padding: 4px 10px;
            border-radius: 4px;
            cursor: pointer;
            font-size: 11px;
            font-weight: 500;
            transition: all 0.2s;
            margin-left: auto;
          `;

          syncButton.addEventListener('mouseenter', () => {
            syncButton.style.background = isDarkMode ? '#4a4a4a' : '#e0e0e0';
          });

          syncButton.addEventListener('mouseleave', () => {
            syncButton.style.background = isDarkMode ? '#3a3a3a' : '#f0f0f0';
          });

          const syncError = document.createElement('div');
          syncError.setAttribute('role', 'alert');
          syncError.style.cssText = `flex-basis: 100%; white-space: pre-line; color: ${isDarkMode ? '#FDA29B' : '#B42318'};`;
          linkContainer.style.flexWrap = 'wrap';

          let resetTimer: ReturnType<typeof setTimeout> | undefined;
          const showSyncButton = (text: string, background = isDarkMode ? '#3a3a3a' : '#f0f0f0') => {
            clearTimeout(resetTimer);
            syncButton.textContent = text;
            syncButton.style.background = background;
          };
          closed.signal.addEventListener('abort', () => clearTimeout(resetTimer));

          syncButton.addEventListener('click', async () => {
            syncButton.disabled = true;
            showSyncButton('Syncing…');
            syncError.remove();
            try {
              await this.syncToPlugin(pluginId, chatId, closed.signal);
              if (closed.signal.aborted) return;
              showSyncButton('✓ Synced!', isDarkMode ? '#2d5a2d' : '#90EE90');
              resetTimer = setTimeout(() => showSyncButton('🔄 Sync'), 2000);
            } catch (error) {
              if (closed.signal.aborted) return;
              debugLogger.error('[Plugins] Sync failed:', pluginId);
              showSyncButton('🔄 Sync');
              syncError.textContent = `Sync failed. ${error instanceof Error ? error.message : ''}`.trim();
              linkContainer.appendChild(syncError);
            } finally {
              syncButton.disabled = false;
            }
          });

          linkContainer.appendChild(syncButton);
          debugLogger.log(`[Plugins] Added sync button for plugin ${pluginId}`);
        }

        tooltip.appendChild(linkContainer);

        debugLogger.log(`[Plugins] Added "View More" link:`, content.link);
      }

      // Append tooltip to document body
      document.body.appendChild(tooltip);

      debugLogger.log(`[Plugins] ===== Tooltip appended to DOM =====`);
      debugLogger.log(`[Plugins] Tooltip ID: ${tooltip.id}`);
      debugLogger.log(`[Plugins] Tooltip in DOM: ${document.body.contains(tooltip)}`);
      debugLogger.log(`[Plugins] Tooltip visible: ${tooltip.offsetParent !== null}`);
      debugLogger.log(`[Plugins] Tooltip position:`, {
        top: tooltip.style.top,
        left: tooltip.style.left,
        offsetTop: tooltip.offsetTop,
        offsetLeft: tooltip.offsetLeft,
        clientWidth: tooltip.clientWidth,
        clientHeight: tooltip.clientHeight
      });
      debugLogger.log(`[Plugins] Display name: ${displayName}`);
      debugLogger.log(`[Plugins] Has content div: ${!!contentDiv}`);
      debugLogger.log(`[Plugins] Has link: ${!!(content && content.link)}`);

      // Add mouse leave handler to tooltip to hide it when mouse leaves
      tooltip.addEventListener('mouseleave', () => {
        this.closeTooltip(pluginId);
      });

      debugLogger.log(`[Plugins] Tooltip fully created for plugin ${pluginId}`);
    } catch (error) {
      debugLogger.error('[Plugins] Error showing tooltip:', error);
    }
  }

  /**
   * Create a copy button for tooltip content
   *
   * @param text - Text to copy
   * @param isDarkMode - Whether dark mode is active
   * @returns Copy button element
   */
  private createCopyButton(text: string, isDarkMode: boolean): HTMLElement {
    const copyButton = document.createElement('button');
    copyButton.textContent = '📋';
    copyButton.style.cssText = `
      background: ${isDarkMode ? '#3a3a3a' : '#f0f0f0'};
      border: 1px solid ${isDarkMode ? '#4a4a4a' : '#d0d0d0'};
      color: ${isDarkMode ? '#e9e9e9' : '#333'};
      padding: 2px 6px;
      border-radius: 3px;
      cursor: pointer;
      font-size: 10px;
      transition: all 0.2s;
      opacity: 0.7;
    `;

    copyButton.addEventListener('mouseenter', () => {
      copyButton.style.background = isDarkMode ? '#4a4a4a' : '#e0e0e0';
      copyButton.style.opacity = '1';
    });

    copyButton.addEventListener('mouseleave', () => {
      copyButton.style.background = isDarkMode ? '#3a3a3a' : '#f0f0f0';
      copyButton.style.opacity = '0.7';
    });

    copyButton.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(text);
        copyButton.textContent = '✓';
        copyButton.style.background = isDarkMode ? '#2d5a2d' : '#90EE90';
        setTimeout(() => {
          copyButton.textContent = '📋';
          copyButton.style.background = isDarkMode ? '#3a3a3a' : '#f0f0f0';
        }, 1500);
        debugLogger.log(`[Plugins] Value copied to clipboard`);
      } catch (error) {
        debugLogger.error('[Plugins] Failed to copy value:', error);
      }
    });

    return copyButton;
  }
}
