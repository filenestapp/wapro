import { isPanelCovered } from '../panelCover';
import { PostMessage } from "../../../src/types/whatsapp";
import { debugLogger } from '../../utils/debug';
import { Singleton } from "../../utils/Singleton";
import { makeMessageRequestId } from "../../utils/utils";
import { t } from "../i18nService";
import { ensureWAProThemeInjected } from "../../utils/style";
import { createWAProMark, ensureWAProUI } from "../../utils/waProUI";
import { HOVER_TIP_ATTR, attachHoverTips } from "../../../src/components/ui/hoverTip";
import { PermissionMap } from "../PermissionService";
import { ApiProxyService } from "../ApiProxyService";

const ENTRY_HOME_PAGE = 'dashboard';
const ENTRY_CHECK_INTERVAL_MS = 2000;

/**
 * Finds WhatsApp's left navigation rail by its shape rather than its class
 * names, which change often: a column pinned to the left edge, narrower than
 * 110px and taller than most of the window.
 */
export function findWhatsAppNavRail(doc: Document = document): HTMLElement | null {
    const height = doc.defaultView?.innerHeight || 0;
    if (!height) return null;
    for (const y of [height * 0.12, height * 0.22, height * 0.32]) {
        const stack = doc.elementsFromPoint(28, y) as HTMLElement[];
        const hit = stack.find((el) => !el.closest('.wa-pro-rail-slot, #wa-plus-drawer, #wa-plus-overlay, .wa-pro-slash'));
        let node: HTMLElement | null = hit || null;
        while (node && node !== doc.body) {
            const rect = node.getBoundingClientRect();
            if (rect.left <= 2 && rect.width >= 44 && rect.width <= 110 && rect.height >= height * 0.6) {
                return node;
            }
            node = node.parentElement;
        }
    }
    return null;
}

/**
 * Returns the rail item after which the WA Pro tile goes: the last item of the
 * rail's top group (chats, calls, status, channels, communities).
 */
export function findNavRailAnchor(rail: HTMLElement): HTMLElement | null {
    const railRect = rail.getBoundingClientRect();
    const middle = railRect.top + railRect.height / 2;
    const controls = Array.from(
        rail.querySelectorAll<HTMLElement>('button, [role="button"], [role="tab"], a[href]')
    ).filter((el) => {
        if (el.closest('.wa-pro-rail-slot')) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.top < middle;
    });
    const outermost = controls.filter((el) => !controls.some((other) => other !== el && other.contains(el)));
    if (outermost.length === 0) return null;
    const last = outermost[outermost.length - 1];
    if (outermost.length === 1) return last;

    let commonParent: HTMLElement | null = outermost[0].parentElement;
    while (commonParent && !commonParent.contains(last)) {
        commonParent = commonParent.parentElement;
    }
    if (!commonParent) return last;

    let item: HTMLElement = last;
    while (item.parentElement && item.parentElement !== commonParent) {
        item = item.parentElement;
    }
    return item;
}

export class MainUI extends Singleton<MainUI> {
    public entryTile: HTMLButtonElement | null = null;
    public entrySlot: HTMLDivElement | null = null;
    public autoReplySwitch: HTMLButtonElement | null = null;
    public todoBadgeEl?: HTMLSpanElement;
    public overlay: HTMLDivElement | null = null;
    public drawer: HTMLDivElement | null = null;
    public resizeHandle: HTMLDivElement | null = null;
    public iframe: HTMLIFrameElement | null = null;
    public iframeReady: boolean = false;
    public pendingMessages: any[] = [];
    public isResizing: boolean = false;
    public startX: number = 0;
    public startY: number = 0;
    public startWidth: number = 0;
    public isDrawerOpen: boolean = false;
    public currentUser: any = null;
    public iframeReadyCallback?: () => void;
    private appReady: boolean = false;
    private autoReplyEnabled: boolean = false;
    private currentTimeBasedReply: any = null;
    private autoReplyProcessingCount: number = 0;
    private permissions: PermissionMap = {};
    private todoPending: number = 0;
    private todoOverdue: number = 0;
    private entryTimer: ReturnType<typeof setInterval> | null = null;
    private readonly boundHandleResize = (e: MouseEvent) => this.handleResize(e);
    private readonly boundStopResize = () => this.stopResize();
    private readonly boundHandleWindowResize = () => this.handleWindowResize();

    constructor() {
        super();
    }

    // Public: update the to-do badge on the WA Pro tile with counts from the panel
    public updateTodoBadge(pendingCount: number, overdueCount: number): void {
        this.todoPending = Math.max(0, pendingCount || 0);
        this.todoOverdue = Math.max(0, overdueCount || 0);
        this.renderTodoBadge();
    }

    private renderTodoBadge(): void {
        const badge = this.todoBadgeEl;
        if (!badge) return;
        const count = this.todoOverdue > 0 ? this.todoOverdue : this.todoPending;
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.classList.toggle('is-visible', count > 0);
        badge.classList.toggle('is-late', this.todoOverdue > 0);
        this.updateEntryLabel();
    }

    public init(currentUser: any, iframeReadyCallback: () => void): void {
        this.currentUser = currentUser;
        // Inject shared theme/styles once
        ensureWAProThemeInjected();
        ensureWAProUI();
        this.createDrawer();
        this.iframeReadyCallback = function() {
            this.createEntry();
            iframeReadyCallback();
        };
    }

    public getAutoReplyEnabled(): boolean {
        return this.autoReplyEnabled;
    }

    public beginAutoReplyProcessing(): void {
        this.autoReplyProcessingCount += 1;
        this.updateAutoReplyToggleUI();
    }

    public endAutoReplyProcessing(): void {
        this.autoReplyProcessingCount = Math.max(0, this.autoReplyProcessingCount - 1);
        this.updateAutoReplyToggleUI();
    }

    public setPermissions(permissions: PermissionMap): void {
        this.permissions = permissions || {};
        if (this.iframeReady) {
            this.sendToIframe({ type: 'PERMISSIONS_UPDATED', payload: { permissions: this.permissions } });
        }
    }

    public updateTimeBasedReplyState(currentReply?: any): void {
        this.currentTimeBasedReply = currentReply;
        this.updateAutoReplyToggleUI();
    }

    public async saveAutoReplyState(enabled: boolean, sendToIframe: boolean = true): Promise<void> {
        // The panel would not save it.
        if (isPanelCovered()) return;
        try {
            this.autoReplyEnabled = enabled;
            // Send message to iframe to sync the setting
            if (sendToIframe) {
                this.sendToIframe({
                    type: 'AUTO_REPLY_TOGGLE_CHANGED',
                    payload: { enabled }
                });
            }
        } catch (error) {
            debugLogger.error('Failed to save auto-reply state:', error);
        }
    }

    // ---------- WA Pro entry: a tile in WhatsApp's left nav rail ----------

    public createEntry(): void {
        if (window.location.hostname !== 'web.whatsapp.com') return;
        ensureWAProUI();
        if (!this.entryTile) {
            this.entryTile = this.buildEntryTile();
            this.updateAutoReplyToggleUI();
        }
        this.mountEntry();
        if (!this.entryTimer) {
            this.entryTimer = setInterval(() => this.keepEntryMounted(), ENTRY_CHECK_INTERVAL_MS);
        }
    }

    private buildEntryTile(): HTMLButtonElement {
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'wa-pro-rail-tile';
        tile.setAttribute('aria-haspopup', 'dialog');
        tile.setAttribute('aria-expanded', 'false');
        tile.innerHTML = '<span class="wa-pro-badge" aria-hidden="true"></span><span class="wa-pro-status-dot" aria-hidden="true"></span>';
        tile.prepend(createWAProMark());
        this.todoBadgeEl = tile.querySelector('.wa-pro-badge') as HTMLSpanElement;
        tile.addEventListener('click', () => {
            if (this.isDrawerOpen) {
                this.closeDrawer();
            } else {
                this.openDrawer(ENTRY_HOME_PAGE);
            }
        });
        attachHoverTips(tile);
        this.renderTodoBadge();
        return tile;
    }

    private mountEntry(): void {
        const tile = this.entryTile;
        if (!tile) return;
        const rail = findWhatsAppNavRail();
        const anchor = rail ? findNavRailAnchor(rail) : null;
        if (anchor && anchor.parentElement) {
            if (!this.entrySlot) {
                this.entrySlot = document.createElement('div');
                this.entrySlot.className = 'wa-pro-rail-slot';
            }
            tile.classList.remove('is-floating');
            this.entrySlot.appendChild(tile);
            if (anchor.nextElementSibling !== this.entrySlot) {
                anchor.insertAdjacentElement('afterend', this.entrySlot);
            }
            return;
        }
        // Fallback when the rail can't be found: a floating tile, bottom left.
        this.entrySlot?.remove();
        tile.classList.add('is-floating');
        if (tile.parentElement !== document.body) {
            document.body.appendChild(tile);
        }
    }

    private keepEntryMounted(): void {
        const tile = this.entryTile;
        if (!tile) return;
        const floating = tile.classList.contains('is-floating');
        if (!tile.isConnected || floating || !this.entrySlot?.isConnected) {
            this.mountEntry();
        }
    }

    private updateEntryLabel(): void {
        const tile = this.entryTile;
        if (!tile) return;
        let label = t('waProOpen');
        const count = this.todoOverdue > 0 ? this.todoOverdue : this.todoPending;
        if (count > 0) {
            label += ' · ' + t('waProTodoCount').replace('{0}', String(count));
        }
        if (this.autoReplyEnabled) {
            label += ' · ' + t('autoReplyOnShort');
        }
        tile.setAttribute(HOVER_TIP_ATTR, label);
        tile.setAttribute('aria-label', label);
    }

    // Refresh texts based on current language
    public updateLanguageUI(): void {
        this.updateAutoReplyToggleUI();
        this.updateEntryLabel();
    }

    // ---------- Auto-reply switch (mounted in the chat strip) ----------

    public getAutoReplySwitch(): HTMLButtonElement {
        if (!this.autoReplySwitch) {
            const sw = document.createElement('button');
            sw.type = 'button';
            sw.className = 'wa-pro-switch';
            sw.setAttribute('role', 'switch');
            sw.innerHTML = '<span class="wa-pro-switch-track" aria-hidden="true"></span><span class="wa-pro-switch-label"></span>';
            sw.addEventListener('click', () => this.toggleAutoReply());
            this.autoReplySwitch = sw;
            this.updateAutoReplyToggleUI();
        }
        return this.autoReplySwitch;
    }

    private updateAutoReplyToggleUI(): void {
        const enabled = this.autoReplyEnabled;
        const replying = enabled && this.autoReplyProcessingCount > 0;
        if (!enabled) {
            this.autoReplyProcessingCount = 0;
        }

        let title = enabled ? t('autoReplyOnTitle') : t('autoReplyOffTitle');
        if (enabled && this.currentTimeBasedReply) {
            const ruleName = this.currentTimeBasedReply.name || '';
            title = t('timeBasedAutoReplyActiveTitle').replace('{0}', ruleName);
        }
        if (replying) {
            title = t('autoReplyReplyingTitle') || title;
        }

        const sw = this.autoReplySwitch;
        if (sw) {
            sw.setAttribute('aria-checked', String(enabled));
            sw.classList.toggle('is-replying', replying);
            sw.title = title;
            const label = sw.querySelector('.wa-pro-switch-label');
            if (label) label.textContent = t('autoReplyLabel');
        }

        const tile = this.entryTile;
        if (tile) {
            tile.classList.toggle('is-auto-on', enabled);
            tile.classList.toggle('is-replying', replying);
            this.updateEntryLabel();
        }
    }

    public async toggleAutoReply(): Promise<void> {
        const newState = !this.autoReplyEnabled;
        await this.saveAutoReplyState(newState);
        this.updateAutoReplyToggleUI();
    }

    public updateAutoReplyFromIframe(enabled: boolean): void {
        this.autoReplyEnabled = enabled;
        this.updateAutoReplyToggleUI();
    }

    public openDrawerWithPage(page: string): void {
        this.openDrawer(page);
    }

    public setAppReady(appReady: boolean): void {
        this.appReady = appReady;
    }

    public getAppReady(): boolean {
        return this.appReady;
    }

    public createDrawer(): void {
        const desktopRuntime = this.isDesktopRuntime();
        const panelIsConnected = desktopRuntime || this.iframe?.isConnected;
        if (this.drawer?.isConnected && this.overlay?.isConnected && panelIsConnected) {
            return;
        }
        this.destroyDrawer();
        // Create overlay
        this.overlay = document.createElement('div');
        this.overlay.id = 'wa-plus-overlay';
        this.overlay.addEventListener('click', () => this.closeDrawer());

        // Create drawer
        this.drawer = document.createElement('div');
        this.drawer.id = 'wa-plus-drawer';

        // Set default width to 50% of screen width
        const defaultWidth = Math.floor(window.innerWidth * 0.5);
        this.drawer.style.width = `${defaultWidth}px`;
        // add min-width to drawer
        // A narrow window keeps a strip of the overlay, because a click on it closes the panel.
        this.drawer.style.minWidth = 'min(950px, 90vw)';

        // Create resize handle
        this.resizeHandle = document.createElement('div');
        this.resizeHandle.className = 'resize-handle';
        this.resizeHandle.addEventListener('mousedown', (e) => this.startResize(e));        

        this.drawer.appendChild(this.resizeHandle);
        document.body.appendChild(this.overlay);
        document.body.appendChild(this.drawer);

        document.addEventListener('keydown', this.handleKeyPress);

        // Add resize event listeners
        document.addEventListener('mousemove', this.boundHandleResize);
        document.addEventListener('mouseup', this.boundStopResize);

        // Add window resize handler to maintain proportional width
        window.addEventListener('resize', this.boundHandleWindowResize);

        if (desktopRuntime) {
            this.iframeReady = true;
            ApiProxyService.getInstance().setMainUI(this);
            queueMicrotask(() => {
                this.processPendingMessages();
                this.iframeReadyCallback?.();
                this.sendToIframe({
                    type: 'WA_INJECT_READY',
                    payload: {
                        ready: true,
                        user: this.currentUser,
                        permissions: this.permissions
                    }
                });
            });
            return;
        }

        // Create iframe to load the React app
        this.iframe = document.createElement('iframe');
        // Pass userId as URL parameter for early database initialization
        const panelUrl = new URL(chrome.runtime.getURL('panel/index.html'));
        if (this.currentUser?.id) {
            panelUrl.searchParams.set('userId', this.currentUser.id);
        }

        // Pass debug parameter from parent window URL to iframe
        const parentUrlParams = new URLSearchParams(window.location.search);
        const debugParam = parentUrlParams.get('debug');
        if (debugParam !== null) {
            panelUrl.searchParams.set('debug', debugParam);
        }

        this.iframe.src = panelUrl.toString();
        // Set appropriate permissions for the iframe
        // this.iframe.allow = 'clipboard-read; clipboard-write; geolocation; microphone; camera';

        // Handle iframe load
        this.iframe.onload = () => {
            debugLogger.log('Iframe loaded, marking as ready');
            this.iframeReady = true;

            // Set iframe reference for apiProxy
            const apiProxy = ApiProxyService.getInstance();
            apiProxy.setIframe(this.iframe!);

            this.processPendingMessages();
            this.iframeReadyCallback?.();
            this.sendToIframe({ type: 'WA_INJECT_READY', payload: { ready: true, user: this.currentUser, permissions: this.permissions } });
        };

        this.drawer.appendChild(this.iframe);
    }

    public startResize(e: MouseEvent): void {
        if (!this.drawer) return;
        this.isResizing = true;
        this.startX = e.clientX;
        this.startWidth = parseInt(document.defaultView?.getComputedStyle(this.drawer).width || '0', 10);
        document.body.style.cursor = 'ew-resize';
        document.body.style.userSelect = 'none';
        if (this.iframe) {
            this.iframe.style.pointerEvents = 'none';
        }
        e.preventDefault();
    }

    public handleResize(e: MouseEvent): void {
        if (!this.isResizing) return;
        if (!this.drawer) return;

        // Fix the calculation: when dragging left (decreasing clientX), increase width
        // when dragging right (increasing clientX), decrease width
        const width = this.startWidth + (this.startX - e.clientX);
        this.setDrawerWidth(width);
    }

    public setDrawerWidth(width: number): void {
        if (!this.drawer) return;
        const maxWidth = window.innerWidth * 0.9;
        const minWidth = Math.min(400, maxWidth);
        width = Math.max(width, minWidth);
        width = Math.min(width, maxWidth);
        this.drawer.style.width = width + 'px';
        this.notifyDesktopPanelState(this.isDrawerOpen);
    }

    public stopResize(): void {
        if (!this.isResizing) return;

        this.isResizing = false;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        if (this.iframe) {
            this.iframe.style.pointerEvents = '';
        }
    }

    public handleWindowResize(): void {
        if (!this.drawer) return;

        const currentWidth = parseInt(this.drawer.style.width || '0', 10);

        this.setDrawerWidth(currentWidth);
    }

    public toggleDrawer(): void {
        if (this.isDrawerOpen) {
            this.closeDrawer();
        } else {
            this.openDrawer();
        }
    }

    public openDrawer(page?: string): void {
        this.isDrawerOpen = true;
        this.drawer?.classList.add('open');
        this.overlay?.classList.add('show');
        this.entryTile?.setAttribute('aria-expanded', 'true');

        // Send message to iframe that drawer is opening
        this.sendToIframe({ type: 'DRAWER_OPENED', payload: { page } });
        this.notifyDesktopPanelState(true);
    }

    public closeDrawer(): void {
        this.isDrawerOpen = false;
        this.drawer?.classList.remove('open');
        this.overlay?.classList.remove('show');
        this.entryTile?.setAttribute('aria-expanded', 'false');

        // Send message to iframe that drawer is closing
        this.sendToIframe({ type: 'DRAWER_CLOSED' });
        this.notifyDesktopPanelState(false);
    }

    public destroyDrawer(): void {
        // Clean up event listeners
        document.removeEventListener('mousemove', this.boundHandleResize);
        document.removeEventListener('mouseup', this.boundStopResize);
        window.removeEventListener('resize', this.boundHandleWindowResize);
        document.removeEventListener('keydown', this.handleKeyPress);

        // Remove DOM elements
        if (this.drawer) {
            this.drawer.remove();
            this.drawer = null;
        }
        if (this.overlay) {
            this.overlay.remove();
            this.overlay = null;
        }
        if (this.iframe) {
            this.iframe = null;
        }
        if (this.resizeHandle) {
            this.resizeHandle = null;
        }

        this.isDrawerOpen = false;
        this.iframeReady = false;
    }

    public handleKeyPress = (event: KeyboardEvent): void => {
        // Close drawer on Escape key
        if (event.key === 'Escape' && this.isDrawerOpen) {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            this.closeDrawer();
        }
    }

    public processPendingMessages(): void {
        if (this.pendingMessages.length > 0) {
            debugLogger.log(`Processing ${this.pendingMessages.length} pending messages`);
            this.pendingMessages.forEach(message => {
                this.postMessageToPanel(message);
            });
            this.pendingMessages = [];
        }
    }

    public sendToIframe(message: PostMessage): PostMessage {
        message = makeMessageRequestId(message);
        if (this.iframeReady && (this.isDesktopRuntime() || this.iframe?.contentWindow)) {
            debugLogger.log('Content script sending message to iframe:', message.type, message.requestId);
            this.postMessageToPanel(message);
        } else {
            debugLogger.log('Iframe not ready, queuing message:', message.type, message.requestId);
            this.pendingMessages.push(message);
        }
        return message;
    }

    private isDesktopRuntime(): boolean {
        return document.documentElement.dataset.waProDesktop === 'true';
    }

    private postMessageToPanel(message: PostMessage): void {
        if (this.isDesktopRuntime()) {
            window.postMessage(
                {
                    channel: 'WA_PRO_DESKTOP_BRIDGE',
                    type: 'PANEL_MESSAGE',
                    message
                },
                window.location.origin
            );
            return;
        }

        this.iframe?.contentWindow?.postMessage(message, '*');
    }

    private notifyDesktopPanelState(visible: boolean): void {
        if (!this.isDesktopRuntime() || !this.drawer) return;

        const rect = this.drawer.getBoundingClientRect();
        window.postMessage(
            {
                channel: 'WA_PRO_DESKTOP_BRIDGE',
                type: 'PANEL_VIEW_STATE',
                visible,
                bounds: {
                    x: Math.max(0, window.innerWidth - rect.width),
                    y: 0,
                    width: rect.width,
                    height: window.innerHeight
                }
            },
            window.location.origin
        );
    }
}
