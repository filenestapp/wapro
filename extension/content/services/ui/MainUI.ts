import { PostMessage } from "../../../src/types/whatsapp";
import { debugLogger } from '../../utils/debug';
import { Singleton } from "../../utils/Singleton";
import { makeMessageRequestId } from "../../utils/utils";
import { t } from "../i18nService";
import { ensureWAProThemeInjected } from "../../utils/style";
import { PermissionMap } from "../PermissionService";
import { ApiProxyService } from "../ApiProxyService";

export class MainUI extends Singleton<MainUI> {
    public menuBar: HTMLDivElement | null = null;
    public toggleButton: HTMLButtonElement | null = null;
    public autoReplyToggle: HTMLButtonElement | null = null;
    public menuItems: HTMLElement[] = [];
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
    public isMenuExpanded: boolean = false;
    public currentUser: any = null;
    public iframeReadyCallback?: () => void;
    private appReady: boolean = false;
    private autoReplyEnabled: boolean = false;
    private currentTimeBasedReply: any = null;
    private autoReplyProcessingCount: number = 0;
    private permissions: PermissionMap = {};
    private readonly boundHandleResize = (e: MouseEvent) => this.handleResize(e);
    private readonly boundStopResize = () => this.stopResize();
    private readonly boundHandleWindowResize = () => this.handleWindowResize();
    private readonly menuBarPositionStorageKey = 'wa-plus-menu-bar-position-v1';
    private readonly menuBarDragThreshold = 4;
    private readonly menuBarViewportInset = 12;
    private readonly boundStartMenuBarDrag = (e: PointerEvent) => this.startMenuBarDrag(e);
    private readonly boundHandleMenuBarDrag = (e: PointerEvent) => this.handleMenuBarDrag(e);
    private readonly boundStopMenuBarDrag = () => this.stopMenuBarDrag();
    private readonly boundSuppressDraggedMenuClick = (e: MouseEvent) => this.suppressDraggedMenuClick(e);
    private menuBarDragStartX: number = 0;
    private menuBarDragStartY: number = 0;
    private menuBarDragOffsetY: number = 0;
    private menuBarIsDragging: boolean = false;
    private menuBarMovedDuringDrag: boolean = false;
    private menuBarSuppressNextClick: boolean = false;
    private menuBarHasCustomPosition: boolean = false;
    private menuBarPreviousBodyUserSelect: string = '';


    constructor() {
        super();
    }

    // Public: update Todo badge with counts from panel
    public updateTodoBadge(pendingCount: number, overdueCount: number): void {
        debugLogger.log('updateTodoBadge', pendingCount, overdueCount, this.todoBadgeEl);
        if (!this.todoBadgeEl) return;
        const count = overdueCount > 0 ? overdueCount : pendingCount;
        if (!count || count <= 0) {
            this.todoBadgeEl.textContent = '';
            this.todoBadgeEl.classList.remove('warn');
            this.todoBadgeEl.style.display = 'none';
            return;
        }
        this.todoBadgeEl.style.display = 'inline-flex';
        if(overdueCount > 0 && overdueCount < pendingCount) {
            this.todoBadgeEl.textContent = `${overdueCount}/${pendingCount}`;
        } else {
            this.todoBadgeEl.textContent = String(count);
        }
        if (overdueCount > 0) this.todoBadgeEl.classList.add('warn'); else this.todoBadgeEl.classList.remove('warn');
    }

    public init(currentUser: any, iframeReadyCallback: () => void): void {
        this.currentUser = currentUser;
        // Inject shared theme/styles once
        ensureWAProThemeInjected();
        // Load user permissions
        // this.loadPermissions(currentUser);
        // this.loadAutoReplyState();
        this.createDrawer();
        this.iframeReadyCallback = function() {
            this.createMenuBar();
            iframeReadyCallback();
        };
    }

    // private async loadPermissions(currentUser: any): Promise<void> {
    //     try {
    //         const svc = PermissionService.getInstance();
    //         svc.setUser(currentUser);
    //         this.permissions = await svc.load();
    //         // Notify iframe if ready, otherwise queued by sendToIframe
    //         // Permissions will be sent with WA_INJECT_READY payload
    //     } catch (e) {
    //         debugLogger.warn('Failed to load permissions, using defaults', e);
    //     }
    // }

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

    public createMenuBar(): void {
        if (this.menuBar?.isConnected) {
            return;
        }
        document.getElementById('wa-plus-menu-bar')?.remove();
        this.menuItems = [];
        // Create main menu bar container
        this.menuBar = document.createElement('div');
        this.menuBar.id = 'wa-plus-menu-bar';
        this.menuBar.className = 'wa-plus-menu-bar';
        // Start expanded by default
        this.menuBar.classList.add('expanded');
        this.isMenuExpanded = true;

        // Create auto-reply toggle button
        this.autoReplyToggle = document.createElement('button');
        this.autoReplyToggle.className = 'wa-plus-auto-reply-toggle';
        this.autoReplyToggle.type = 'button';
        this.updateAutoReplyToggleUI();

        // Create toggle button (always visible)
        this.toggleButton = document.createElement('button');
        this.toggleButton.className = 'wa-plus-toggle-btn';
        this.toggleButton.type = 'button';
        this.toggleButton.setAttribute('aria-controls', 'wa-plus-menu-items');
        this.updateToggleButtonIcon();

        // Add click event to toggle button for expanding/collapsing menu
        this.toggleButton.addEventListener('click', () => {
            this.toggleMenu();
        });

        // Remove hover-based expansion - only use click toggle
        this.autoReplyToggle.addEventListener('click', () => this.toggleAutoReply());

        // Create menu items container
        const menuItemsContainer = document.createElement('div');
        menuItemsContainer.className = 'wa-plus-menu-items';
        menuItemsContainer.id = 'wa-plus-menu-items';
        menuItemsContainer.addEventListener('transitionend', () => this.constrainMenuBarToViewport());
        // Ensure icon styles exist
        this.ensureMenuIconStyles();

        // Define menu items
        const menuIcons = {
            dashboard: chrome.runtime.getURL('assets/functions/layout-dashboard.svg'),
            contacts: chrome.runtime.getURL('assets/functions/contact.svg'),
            bulkmessage: chrome.runtime.getURL('assets/functions/mails.svg'),
            todolist: chrome.runtime.getURL('assets/functions/list-todo.svg'),
            knowledge: chrome.runtime.getURL('assets/functions/book.svg'),
            settings: chrome.runtime.getURL('assets/functions/settings.svg'),
        } as const;

        const menuItems = [
            { id: 'dashboard', iconUrl: menuIcons.dashboard, text: t('menuDashboard'), page: 'dashboard' },
            { id: 'contacts', iconUrl: menuIcons.contacts, text: t('menuContacts'), page: 'contacts' },
            { id: 'bulkmessage', iconUrl: menuIcons.bulkmessage, text: t('menuBulkMessage'), page: 'bulk-message' },
            { id: 'todolist', iconUrl: menuIcons.todolist, text: t('menuTodoList'), page: 'todolist' },
            { id: 'knowledge', iconUrl: menuIcons.knowledge, text: t('menuKnowledge'), page: 'knowledge-base' },
            { id: 'settings', iconUrl: menuIcons.settings, text: t('menuSettings'), page: 'settings' }
        ];

        // Create menu item elements
        menuItems.forEach((item) => {
            const menuItem = document.createElement('button');
            menuItem.className = 'wa-plus-menu-item';
            menuItem.type = 'button';
            menuItem.style.position = 'relative'; // Make menu items position relative to hold badge
            const badgeSpan = item.id === 'todolist' ? '<span class="wa-plus-badge"></span>' : '';
            menuItem.innerHTML = `${badgeSpan}<span class="wa-plus-icon" data-icon-url="${item.iconUrl}"></span><span class="menu-text">${item.text}</span>`;
            menuItem.title = item.text;
            menuItem.setAttribute('aria-label', item.text);
            menuItem.dataset.page = item.page;
            menuItem.setAttribute('data-icon-url', item.iconUrl);
            if (item.id === 'todolist') {
                this.todoBadgeEl = menuItem.querySelector('.wa-plus-badge') as HTMLSpanElement | undefined;
            }
            this.applyMenuIconMask(menuItem);

            menuItem.addEventListener('click', () => this.openDrawerWithPage(item.page));
            menuItemsContainer.appendChild(menuItem);
            this.menuItems.push(menuItem);
        });

        // Create controls for the buttons that stay visible when collapsed.
        const controlsContainer = document.createElement('div');
        controlsContainer.className = 'wa-plus-menu-controls';

        // Keep the collapse control at the top so the menu expands downward.
        controlsContainer.appendChild(this.toggleButton);
        controlsContainer.appendChild(this.autoReplyToggle);

        // Assemble a top-anchored vertical menu.
        this.menuBar.appendChild(controlsContainer);
        this.menuBar.appendChild(menuItemsContainer);

        // Add styles
        this.addMenuBarStyles();

        // Initially hide menu bar from main screen (only visible on WhatsApp)
        this.menuBar.style.display = window.location.hostname === 'web.whatsapp.com' ? 'flex' : 'none';

        document.body.appendChild(this.menuBar);
        this.enableMenuBarDragging();
    }

    // Refresh menu bar texts based on current language
    public updateLanguageUI(): void {
        // Update toggle button title based on current expand/collapse state
        this.updateToggleButtonIcon();
        // Update auto-reply toggle title
        this.updateAutoReplyToggleUI();
        // Update menu items text and titles
        const getKeyForPage = (page?: string) => {
            switch (page) {
                case 'dashboard': return 'menuDashboard';
                case 'contacts': return 'menuContacts';
                case 'bulk-message': return 'menuBulkMessage';
                case 'knowledge-base': return 'menuKnowledge';
                case 'settings': return 'menuSettings';
                case 'todolist': return 'menuTodoList';
                default: return 'menuDashboard';
            }
        };
        this.menuItems.forEach((menuItemEl) => {
            const el = menuItemEl as HTMLButtonElement;
            const page = el.dataset.page;
            const iconUrl = el.getAttribute('data-icon-url') || '';
            const key = getKeyForPage(page);
            const text = t(key as any);
            const badgeHtml = page === 'todolist' ? '<span class="wa-plus-badge"></span>' : '';
            el.innerHTML = `${badgeHtml}<span class="wa-plus-icon" data-icon-url="${iconUrl}"></span><span class="menu-text">${text}</span>`;
            if (page === 'todolist') {
                this.todoBadgeEl = el.querySelector('.wa-plus-badge') as HTMLSpanElement | undefined;
            }
            el.title = text;
            el.setAttribute('aria-label', text);
            this.applyMenuIconMask(el);
        });
    }

    // Ensure CSS for masked icons
    private ensureMenuIconStyles(): void {
        const styleId = 'wa-plus-menu-icon-style';
        if (document.getElementById(styleId)) return;
        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = `
            .wa-plus-icon { 
                display:inline-block; width:16px; height:16px; margin-right:6px; vertical-align:middle; 
                background-color: currentColor;
                -webkit-mask-repeat:no-repeat; -webkit-mask-position:center; -webkit-mask-size:contain; 
                mask-repeat:no-repeat; mask-position:center; mask-size:contain;
            }
        `;
        document.head.appendChild(style);
    }

    // Apply mask-image from data-icon-url and ensure color
    private applyMenuIconMask(buttonEl: HTMLElement): void {
        const icon = buttonEl.querySelector('.wa-plus-icon') as HTMLElement | null;
        if (!icon) return;
        const url = icon.getAttribute('data-icon-url') || '';
        this.setMaskImage(icon, url);
        // Color derives from currentColor (button text color)
        const color = getComputedStyle(buttonEl).color || 'white';
        icon.style.backgroundColor = color;
    }

    private setMaskImage(iconEl: HTMLElement, url: string): void {
        iconEl.style.webkitMaskImage = `url(${url})`;
        iconEl.style.maskImage = `url(${url})`;
    }

    private updateAutoReplyToggleUI(): void {
        if (!this.autoReplyToggle) return;

        let iconUrl = '';
        let iconColor = 'rgba(255, 255, 255, 0.7)';
        let title = t('autoReplyOffTitle');
        let classList = 'wa-plus-auto-reply-toggle';
        const isAutoReplyProcessing = this.autoReplyEnabled && this.autoReplyProcessingCount > 0;

        if (this.autoReplyEnabled) {
            if (this.currentTimeBasedReply) {
                // Time-based auto-reply is active with current rule
                iconUrl = chrome.runtime.getURL('assets/functions/alarm-clock.svg');
                iconColor = '#2196F3'; // Blue color for time-based
                const ruleName = this.currentTimeBasedReply.name || 'Active Rule';
                title = t('timeBasedAutoReplyActiveTitle').replace('{0}', ruleName);
                classList += ' active time-based';
            } else {
                // Regular auto-reply
                iconUrl = chrome.runtime.getURL('assets/functions/bot.svg');
                iconColor = '#4CAF50'; // Green color for active
                title = t('autoReplyOnTitle');
                classList += ' active';
            }

            if (isAutoReplyProcessing) {
                title = t('autoReplyReplyingTitle') || title;
                classList += ' replying';
            }
        } else {
            iconUrl = chrome.runtime.getURL('assets/functions/bot-off.svg');
            iconColor = 'rgba(255, 255, 255, 0.7)'; // White/gray for off
            title = t('autoReplyOffTitle');
            this.autoReplyProcessingCount = 0;
        }

        this.autoReplyToggle.innerHTML = `<span class="auto-reply-icon" style="display: inline-block; width: 20px; height: 20px; background-color: ${iconColor}; -webkit-mask-image: url(${iconUrl}); mask-image: url(${iconUrl}); -webkit-mask-repeat: no-repeat; mask-repeat: no-repeat; -webkit-mask-position: center; mask-position: center; -webkit-mask-size: contain; mask-size: contain;"></span>`;
        this.autoReplyToggle.title = title;
        this.autoReplyToggle.setAttribute('aria-label', title);
        this.autoReplyToggle.setAttribute('aria-pressed', String(this.autoReplyEnabled));
        this.autoReplyToggle.className = classList;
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

    public toggleMenu(): void {
        if (this.isMenuExpanded) {
            this.collapseMenu();
        } else {
            this.expandMenu();
        }
    }

    public expandMenu(): void {
        this.isMenuExpanded = true;
        this.menuBar?.classList.remove('collapsed');
        this.menuBar?.classList.add('expanded');
        this.updateToggleButtonIcon();
        this.constrainMenuBarToViewport();
    }

    public collapseMenu(): void {
        this.isMenuExpanded = false;
        this.menuBar?.classList.remove('expanded');
        this.menuBar?.classList.add('collapsed');
        this.updateToggleButtonIcon();
        this.constrainMenuBarToViewport();
    }

    private updateToggleButtonIcon(): void {
        if (!this.toggleButton) return;

        const iconUrl = chrome.runtime.getURL('assets/functions/chevron-down.svg');
        this.toggleButton.innerHTML = `<span class="wa-plus-toggle-icon" aria-hidden="true" style="-webkit-mask-image: url(${iconUrl}); mask-image: url(${iconUrl});"></span>`;
        this.toggleButton.setAttribute('aria-expanded', String(this.isMenuExpanded));

        if (this.isMenuExpanded) {
            this.toggleButton.title = t('collapseMenu');
            this.toggleButton.setAttribute('aria-label', t('collapseMenu'));
        } else {
            this.toggleButton.title = t('expandMenu');
            this.toggleButton.setAttribute('aria-label', t('expandMenu'));
        }
    }

    public openDrawerWithPage(page: string): void {
        this.openDrawer(page);
        // Send page navigation message to iframe
        // this.sendToIframe({ 
        //     type: 'NAVIGATE_TO_PAGE', 
        //     payload: { page } 
        // });
    }

    public setMenuBarPosition(top: number): void {
        if (!this.menuBar) return;
        if (this.menuBarHasCustomPosition) return;
        this.applyMenuBarPosition(this.getConstrainedMenuBarTop(top));
    }

    private enableMenuBarDragging(): void {
        if (!this.menuBar) return;

        this.restoreMenuBarPosition();
        this.constrainMenuBarToViewport();
        this.menuBar.removeEventListener('pointerdown', this.boundStartMenuBarDrag);
        this.menuBar.removeEventListener('click', this.boundSuppressDraggedMenuClick, true);
        this.menuBar.addEventListener('pointerdown', this.boundStartMenuBarDrag);
        this.menuBar.addEventListener('click', this.boundSuppressDraggedMenuClick, true);
    }

    private startMenuBarDrag(event: PointerEvent): void {
        if (!this.menuBar || event.button !== 0) return;

        const rect = this.menuBar.getBoundingClientRect();
        this.menuBarDragStartX = event.clientX;
        this.menuBarDragStartY = event.clientY;
        this.menuBarDragOffsetY = event.clientY - rect.top;
        this.menuBarIsDragging = true;
        this.menuBarMovedDuringDrag = false;

        document.addEventListener('pointermove', this.boundHandleMenuBarDrag);
        document.addEventListener('pointerup', this.boundStopMenuBarDrag);
        document.addEventListener('pointercancel', this.boundStopMenuBarDrag);
    }

    private handleMenuBarDrag(event: PointerEvent): void {
        if (!this.menuBar || !this.menuBarIsDragging) return;

        const deltaX = event.clientX - this.menuBarDragStartX;
        const deltaY = event.clientY - this.menuBarDragStartY;
        const distance = Math.hypot(deltaX, deltaY);
        if (!this.menuBarMovedDuringDrag && distance < this.menuBarDragThreshold) {
            return;
        }

        if (!this.menuBarMovedDuringDrag) {
            this.menuBarMovedDuringDrag = true;
            this.menuBar.classList.add('dragging');
            this.menuBarPreviousBodyUserSelect = document.body.style.userSelect;
            document.body.style.userSelect = 'none';
        }

        event.preventDefault();
        const top = this.getConstrainedMenuBarTop(event.clientY - this.menuBarDragOffsetY);
        this.applyMenuBarPosition(top);
    }

    private stopMenuBarDrag(): void {
        if (!this.menuBarIsDragging) return;

        document.removeEventListener('pointermove', this.boundHandleMenuBarDrag);
        document.removeEventListener('pointerup', this.boundStopMenuBarDrag);
        document.removeEventListener('pointercancel', this.boundStopMenuBarDrag);

        if (this.menuBarMovedDuringDrag && this.menuBar) {
            this.menuBar.classList.remove('dragging');
            this.menuBarSuppressNextClick = true;
            this.menuBarHasCustomPosition = true;
            this.persistMenuBarPosition();
            document.body.style.userSelect = this.menuBarPreviousBodyUserSelect;
        }

        this.menuBarIsDragging = false;
        this.menuBarMovedDuringDrag = false;
    }

    private suppressDraggedMenuClick(event: MouseEvent): void {
        if (!this.menuBarSuppressNextClick) return;
        this.menuBarSuppressNextClick = false;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
    }

    private applyMenuBarPosition(top: number): void {
        if (!this.menuBar) return;
        this.menuBar.style.top = `${Math.round(top)}px`;
        this.menuBar.style.right = `${this.menuBarViewportInset}px`;
        this.menuBar.style.bottom = 'auto';
        this.menuBar.style.left = 'auto';
    }

    private getConstrainedMenuBarTop(top: number): number {
        if (!this.menuBar) return top;

        const rect = this.menuBar.getBoundingClientRect();
        const height = rect.height || this.menuBar.offsetHeight;
        const maxTop = Math.max(
            this.menuBarViewportInset,
            window.innerHeight - height - this.menuBarViewportInset,
        );
        return this.clamp(top, this.menuBarViewportInset, maxTop);
    }

    private constrainMenuBarToViewport(): void {
        if (!this.menuBar) return;

        const inlineTop = Number.parseFloat(this.menuBar.style.top);
        const currentTop = Number.isFinite(inlineTop)
            ? inlineTop
            : this.menuBar.getBoundingClientRect().top;
        this.applyMenuBarPosition(this.getConstrainedMenuBarTop(currentTop));
    }

    private restoreMenuBarPosition(): void {
        if (!this.menuBar) return;

        try {
            const raw = window.localStorage?.getItem(this.menuBarPositionStorageKey);
            if (!raw) return;

            const position = JSON.parse(raw) as { top?: number };
            if (typeof position.top !== 'number') return;

            this.applyMenuBarPosition(this.getConstrainedMenuBarTop(position.top));
            this.menuBarHasCustomPosition = true;
        } catch (error) {
            debugLogger.warn('Failed to restore WA Plus menu position:', error);
        }
    }

    private persistMenuBarPosition(): void {
        if (!this.menuBar) return;

        const top = parseInt(this.menuBar.style.top || '', 10);
        if (!Number.isFinite(top)) return;

        try {
            window.localStorage?.setItem(this.menuBarPositionStorageKey, JSON.stringify({ top }));
        } catch (error) {
            debugLogger.warn('Failed to save WA Plus menu position:', error);
        }
    }

    private clamp(value: number, min: number, max: number): number {
        return Math.min(Math.max(value, min), max);
    }

    public addMenuBarStyles(): void {
        const styleId = 'wa-plus-menu-bar-styles';
        if (document.getElementById(styleId)) return;

        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = `
            .wa-plus-menu-bar {
                position: fixed;
                top: 12px;
                right: 12px;
                background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                width: 50px;
                max-width: calc(100vw - 24px);
                max-height: calc(100vh - 24px);
                max-height: calc(100dvh - 24px);
                border-radius: 25px;
                box-shadow: 0 8px 25px rgba(0, 0, 0, 0.15);
                z-index: 10000;
                display: flex;
                flex-direction: column;
                align-items: stretch;
                justify-content: flex-start;
                gap: 6px;
                padding: 6px;
                user-select: none;
                backdrop-filter: blur(10px);
                border: 1px solid rgba(255, 255, 255, 0.2);
                transition:
                    opacity 0.2s ease,
                    box-shadow 0.2s ease;
                cursor: grab;
                touch-action: none;
                box-sizing: border-box;
            }

            .wa-plus-menu-bar.dragging {
                cursor: grabbing;
                box-shadow: 0 12px 32px rgba(0, 0, 0, 0.24);
            }

            /* Collapsed state: controls stay anchored while menu items fold upward. */
            .wa-plus-menu-bar.collapsed {
                gap: 0;
            }

            .wa-plus-menu-bar.collapsed .wa-plus-menu-items {
                opacity: 0;
                visibility: hidden;
                pointer-events: none;
                max-height: 0;
                min-height: 0;
                overflow: hidden;
                transform-origin: top center;
                transform: translateY(-6px) scaleY(0.96);
            }

            /* Expanded state: menu items flow downward from the fixed controls. */
            .wa-plus-menu-bar.expanded .wa-plus-menu-items {
                opacity: 1;
                visibility: visible;
                pointer-events: auto;
                max-height: calc(100vh - 116px);
                max-height: calc(100dvh - 116px);
                transform: translateY(0) scaleY(1);
            }

            /* Menu items container */
            .wa-plus-menu-items {
                display: flex;
                flex-direction: column;
                gap: 4px;
                align-items: center;
                min-height: 0;
                overflow: visible;
                scrollbar-width: none;
                transition:
                    max-height 0.24s cubic-bezier(0.4, 0, 0.2, 1),
                    opacity 0.18s ease,
                    transform 0.24s cubic-bezier(0.4, 0, 0.2, 1),
                    visibility 0.24s;
                transform-origin: top center;
            }

            .wa-plus-menu-items::-webkit-scrollbar {
                display: none;
            }

            /* Controls remain visible in both states. */
            .wa-plus-menu-controls {
                display: flex;
                flex-direction: column;
                align-items: center;
                gap: 4px;
                flex: 0 0 auto;
            }

            .wa-plus-menu-item {
                background: rgba(255, 255, 255, 0.15);
                border: none;
                border-radius: 18px;
                width: 36px;
                height: 36px;
                padding: 0;
                display: flex;
                align-items: center;
                gap: 4px;
                cursor: pointer;
                font-size: 13px;
                color: white;
                transition:
                    background-color 0.2s ease,
                    box-shadow 0.2s ease;
                white-space: nowrap;
                backdrop-filter: blur(5px);
                flex-shrink: 0;
                justify-content: center;
                position: relative;
            }

            .wa-plus-menu-item:hover,
            .wa-plus-menu-item:focus-visible {
                background: rgba(255, 255, 255, 0.25);
            }

            .wa-plus-menu-item .wa-plus-icon {
                margin-right: 0;
            }

            /* Labels appear to the left without changing the toolbar width. */
            .wa-plus-menu-item .menu-text {
                position: absolute;
                top: 50%;
                right: calc(100% + 10px);
                opacity: 0;
                visibility: hidden;
                transform: translate(4px, -50%);
                padding: 6px 9px;
                border-radius: 8px;
                background: #5f55ba;
                box-shadow: 0 6px 18px rgba(0, 0, 0, 0.2);
                color: white;
                line-height: 1;
                font-weight: 500;
                pointer-events: none;
                transition:
                    opacity 0.16s ease,
                    transform 0.16s ease,
                    visibility 0.16s;
            }

            .wa-plus-menu-bar.expanded .wa-plus-menu-item:hover .menu-text,
            .wa-plus-menu-bar.expanded .wa-plus-menu-item:focus-visible .menu-text {
                opacity: 1;
                visibility: visible;
                transform: translate(0, -50%);
            }

            .wa-plus-menu-bar.collapsed .wa-plus-menu-item .menu-text {
                opacity: 0 !important;
                visibility: hidden !important;
            }

            /* Badge for Todo */
            .wa-plus-badge {
                position: absolute;
                top: -1px;
                right: -1px;
                min-width: 12px;
                height: 12px;
                padding: 0 1px;
                border-radius: 999px;
                background: #22c55e;
                color: #fff;
                font-size: 8px;
                line-height: 12px;
                display: none;
                align-items: center;
                justify-content: center;
                border: 1px solid rgba(255,255,255,0.6);
                box-shadow: 0 2px 6px rgba(0,0,0,0.2);
                z-index: 2;
            }

            .wa-plus-badge.warn {
                background: #ef4444;
            }

            /* Auto reply toggle button */
            .wa-plus-auto-reply-toggle {
                background: rgba(255, 255, 255, 0.15);
                border: none;
                border-radius: 18px;
                width: 36px;
                height: 36px;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                font-size: 16px;
                transition:
                    background-color 0.2s ease,
                    box-shadow 0.2s ease;
                color: white;
                flex-shrink: 0;
            }

            .wa-plus-auto-reply-toggle:hover,
            .wa-plus-auto-reply-toggle:focus-visible {
                background: rgba(255, 255, 255, 0.25);
            }

            .wa-plus-auto-reply-toggle.active {
                background: rgba(76, 175, 80, 0.3);
                box-shadow: 0 0 8px rgba(76, 175, 80, 0.4);
            }

            .wa-plus-auto-reply-toggle.time-based {
                background: rgba(33, 150, 243, 0.3);
                box-shadow: 0 0 8px rgba(33, 150, 243, 0.4);
                animation: pulse-blue 2s infinite;
            }

            .wa-plus-auto-reply-toggle.time-based-standby {
                background: rgba(255, 152, 0, 0.3);
                box-shadow: 0 0 8px rgba(255, 152, 0, 0.4);
            }

            .wa-plus-auto-reply-toggle.replying {
                position: relative;
                background: rgba(34, 197, 94, 0.28);
                box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.48), 0 0 10px rgba(34, 197, 94, 0.36);
                animation: wa-plus-auto-reply-breathe 1.35s ease-in-out infinite;
            }

            .wa-plus-auto-reply-toggle.replying::after {
                content: '';
                position: absolute;
                inset: -3px;
                border-radius: inherit;
                border: 1px solid rgba(34, 197, 94, 0.52);
                opacity: 0.75;
                animation: wa-plus-auto-reply-ring 1.35s ease-out infinite;
                pointer-events: none;
            }

            .wa-plus-auto-reply-toggle.replying .auto-reply-icon {
                animation: wa-plus-auto-reply-icon-pulse 1.05s ease-in-out infinite;
            }

            @keyframes pulse-blue {
                0% { box-shadow: 0 0 8px rgba(33, 150, 243, 0.4); }
                50% { box-shadow: 0 0 12px rgba(33, 150, 243, 0.6); }
                100% { box-shadow: 0 0 8px rgba(33, 150, 243, 0.4); }
            }

            @keyframes wa-plus-auto-reply-breathe {
                0%, 100% { box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.42), 0 0 10px rgba(34, 197, 94, 0.32); }
                50% { box-shadow: 0 0 0 6px rgba(34, 197, 94, 0.08), 0 0 16px rgba(34, 197, 94, 0.52); }
            }

            @keyframes wa-plus-auto-reply-ring {
                0% { transform: scale(0.88); opacity: 0.72; }
                100% { transform: scale(1.2); opacity: 0; }
            }

            @keyframes wa-plus-auto-reply-icon-pulse {
                0%, 100% { transform: scale(1); opacity: 0.92; }
                50% { transform: scale(1.12); opacity: 1; }
            }

            @media (prefers-reduced-motion: reduce) {
                .wa-plus-auto-reply-toggle.replying,
                .wa-plus-auto-reply-toggle.replying::after,
                .wa-plus-auto-reply-toggle.replying .auto-reply-icon {
                    animation: none;
                }

                .wa-plus-auto-reply-toggle.replying {
                    box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.42), 0 0 10px rgba(34, 197, 94, 0.36);
                }
            }

            /* Toggle button */
            .wa-plus-toggle-btn {
                background: rgba(255, 255, 255, 0.2);
                border: none;
                border-radius: 18px;
                width: 36px;
                height: 36px;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                font-size: 16px;
                transition: background-color 0.2s ease;
                color: white;
                flex-shrink: 0;
            }

            .wa-plus-toggle-btn:hover,
            .wa-plus-toggle-btn:focus-visible {
                background: rgba(255, 255, 255, 0.3);
            }

            .wa-plus-toggle-icon {
                width: 18px;
                height: 18px;
                display: block;
                background: currentColor;
                -webkit-mask-repeat: no-repeat;
                mask-repeat: no-repeat;
                -webkit-mask-position: center;
                mask-position: center;
                -webkit-mask-size: contain;
                mask-size: contain;
                transition: transform 0.2s ease;
            }

            .wa-plus-menu-bar.expanded .wa-plus-toggle-icon {
                transform: rotate(180deg);
            }

            .wa-plus-menu-item:focus-visible,
            .wa-plus-auto-reply-toggle:focus-visible,
            .wa-plus-toggle-btn:focus-visible {
                outline: 2px solid rgba(255, 255, 255, 0.95);
                outline-offset: 2px;
            }

            /* State when drawer is open */
            .wa-plus-menu-bar.drawer-open {
                opacity: 0.7;
            }

            .wa-plus-menu-bar.drawer-open:hover {
                opacity: 1;
            }

            @media (max-height: 420px) {
                .wa-plus-menu-items {
                    overflow-x: hidden;
                    overflow-y: auto;
                }

                .wa-plus-menu-item .menu-text {
                    display: none;
                }
            }

            /* Narrow viewport adjustments */
            @media (max-width: 768px) {
                .wa-plus-menu-bar {
                    width: 46px;
                    max-width: calc(100vw - 16px);
                    border-radius: 20px;
                    padding: 5px;
                }

                .wa-plus-menu-item {
                    width: 34px;
                    height: 34px;
                    font-size: 12px;
                    border-radius: 17px;
                }

                .wa-plus-menu-controls {
                    gap: 4px;
                }

                .wa-plus-toggle-btn {
                    width: 32px;
                    height: 32px;
                    font-size: 14px;
                    border-radius: 16px;
                }

                .wa-plus-auto-reply-toggle {
                    width: 32px;
                    height: 32px;
                    font-size: 14px;
                    border-radius: 16px;
                }
            }

            @media (max-width: 480px) {
                .wa-plus-menu-item .menu-text {
                    font-size: 10px;
                }
            }

            @media (prefers-reduced-motion: reduce) {
                .wa-plus-menu-bar,
                .wa-plus-menu-items,
                .wa-plus-toggle-icon,
                .wa-plus-menu-item .menu-text {
                    transition: none;
                }
            }
        `;

        document.head.appendChild(style);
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
        this.drawer.style.minWidth = '950px';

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
        this.constrainMenuBarToViewport();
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
        this.menuBar?.classList.add('drawer-open'); // Add state class when drawer is open

        // Send message to iframe that drawer is opening
        this.sendToIframe({ type: 'DRAWER_OPENED', payload: { page } });
        this.notifyDesktopPanelState(true);
    }

    public closeDrawer(): void {
        this.isDrawerOpen = false;
        this.drawer?.classList.remove('open');
        this.overlay?.classList.remove('show');
        this.menuBar?.classList.remove('drawer-open'); // Remove state class when drawer is closed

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
            debugLogger.log('Content script sending message to iframe:', message);
            this.postMessageToPanel(message);
        } else {
            debugLogger.log('Iframe not ready, queuing message:', message);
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
