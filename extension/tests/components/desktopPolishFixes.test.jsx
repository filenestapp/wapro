import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import enBilling from '../../src/i18n/locales/en/billing';
import zhBilling from '../../src/i18n/locales/zh/billing';
import esBilling from '../../src/i18n/locales/es/billing';
import ptBilling from '../../src/i18n/locales/pt/billing';
import { TranslationProvider, useTranslation } from '../../src/hooks/useTranslation';
import ApiErrorToast from '../../src/components/ui/ApiErrorToast';
import AuthModal from '../../src/components/billing/AuthModal';
import { ThemeProvider } from '../../src/hooks/useTheme';
import Layout from '../../src/components/Layout';
import { authService } from '../../src/services/authService';
import { apiClient } from '../../src/services/apiClient';
import { billingService } from '../../src/services/billingService';
import { whatsappService } from '../../src/services/whatsapp';
import * as commonUtils from '../../src/utils/common';
import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';
import { syncQueue } from '../../src/services/dataProviders/syncQueue';
import { webhookService } from '../../src/services/webhookService';
import { pluginService } from '../../src/services/pluginService';
import {
  convertActionToWorkflowGraph,
  createEmptyWorkflowGraph,
} from '../../src/pages/Workflows/utils/workflowGraph';

const NODE_WIDTH = 176;

describe('desktop CDP polish fixes', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('keeps billing locale templates free of double-brace artifacts and interpolates cleanly', () => {
    for (const localeObj of [enBilling, zhBilling, esBilling, ptBilling]) {
      for (const value of Object.values(localeObj)) {
        expect(value).not.toContain('{{');
        expect(value).not.toContain('}}');
      }
    }

    const Probe = () => {
      const { t } = useTranslation();
      return (
        <div>
          <span data-testid="credits">{t('billingCreditsCount', { remaining: 50, limit: 50 })}</span>
          <span data-testid="double">
            {t('customDouble', { remaining: 10000, limit: 10000 }, '{{remaining}} / {{limit}}')}
          </span>
        </div>
      );
    };

    render(
      <TranslationProvider>
        <Probe />
      </TranslationProvider>,
    );

    expect(screen.getByTestId('credits').textContent).toBe('50 / 50');
    expect(screen.getByTestId('double').textContent).toBe('10000 / 10000');
  });

  it('skips syncQueue retries when unauthenticated and suppresses missingToken 401 toast', async () => {
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(false);
    const op = vi.fn().mockResolvedValue(undefined);
    syncQueue['queue'] = [
      {
        id: 'q1',
        operation: op,
        operationType: 'update',
        entityType: 'contact',
        timestamp: Date.now(),
        retryCount: 0,
      },
    ];

    await syncQueue.processQueue();
    expect(op).not.toHaveBeenCalled();
    syncQueue['queue'] = [];

    render(<ApiErrorToast />);
    window.dispatchEvent(
      new CustomEvent('api:error', {
        detail: { status: 401, code: 'error.auth.missingToken', message: 'error.auth.missingToken' },
      }),
    );
    expect(screen.queryByText(/error\.auth\.missingToken/i)).toBeNull();

    window.dispatchEvent(
      new CustomEvent('api:error', {
        detail: { status: 500, code: 'INTERNAL_ERROR', message: 'Server unavailable' },
      }),
    );
    expect(await screen.findByText('Server unavailable')).toBeTruthy();
  });

  it('opens UpgradeModal when clicking locked sidebar groups or sub-tabs in Free mode', () => {
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(false);
    vi.spyOn(commonUtils, 'loadVersionInfo').mockResolvedValue({ version: '1.0.0' });
    const openUpgradeSpy = vi.fn();
    window.addEventListener('billing:open-upgrade', openUpgradeSpy);

    try {
      render(
        <TranslationProvider>
          <ThemeProvider>
            <Layout
              currentPage="dashboard"
              onPageChange={vi.fn()}
              onClose={vi.fn()}
              pagePermissions={{
                dashboard: true,
                contacts: true,
                todolist: false,
                'bulk-message': false,
                'stats-history': false,
                workflow: false,
                settings: true,
              }}
            >
              <div>content</div>
            </Layout>
          </ThemeProvider>
        </TranslationProvider>,
      );

      // Click locked top tab ("All To-dos" / "allTodos" key resolves to English fallback or key)
      const lockedTab = screen.getAllByRole('tab').find((tab) => tab.getAttribute('aria-selected') === 'false');
      expect(lockedTab).toBeTruthy();
      expect(lockedTab.disabled).toBe(false);
      fireEvent.click(lockedTab);

      expect(openUpgradeSpy).toHaveBeenCalledTimes(1);
      expect(openUpgradeSpy.mock.calls[0][0].detail).toEqual({
        code: 'UPGRADE_REQUIRED',
        feature: 'todolist',
      });

      // Click locked sidebar group (e.g. Bulk)
      const bulkButton = screen.getByRole('button', { name: /bulk/i });
      expect(bulkButton.disabled).toBe(false);
      fireEvent.click(bulkButton);

      expect(openUpgradeSpy).toHaveBeenCalledTimes(2);
      expect(openUpgradeSpy.mock.calls[1][0].detail).toEqual({
        code: 'UPGRADE_REQUIRED',
        feature: 'bulk',
      });
    } finally {
      window.removeEventListener('billing:open-upgrade', openUpgradeSpy);
    }
  });

  it('skips chatListSyncManager cloud sync when unauthenticated', async () => {
    vi.spyOn(authService, 'isAuthenticated').mockReturnValue(false);
    const reqSpy = vi.spyOn(apiClient, 'request');

    await chatListSyncManager.syncAll();
    await chatListSyncManager['syncChatMessages']([
      { id: 'm1', chatId: '123@c.us', body: 'hi', timestamp: Date.now() },
    ]);

    expect(reqSpy).not.toHaveBeenCalled();
  });

  it('closes AuthModal promptly when WhatsApp lookup hangs past 2500ms timeout', async () => {
    vi.spyOn(authService, 'login').mockResolvedValue({ token: 'tok' });
    vi.spyOn(billingService, 'getSubscription').mockResolvedValue(null);
    const getUserSpy = vi.spyOn(whatsappService, 'getCurrentUser').mockImplementation(() => new Promise(() => {}));

    render(
      <TranslationProvider>
        <AuthModal />
      </TranslationProvider>,
    );

    window.dispatchEvent(new CustomEvent('billing:open-auth', { detail: { mode: 'login' } }));
    const emailInput = await screen.findByPlaceholderText('you@company.com');
    const passInput = screen.getByPlaceholderText('••••••••');

    vi.useFakeTimers();
    try {
      fireEvent.change(emailInput, { target: { value: 'team@wapro.local' } });
      fireEvent.change(passInput, { target: { value: 'TeamPass123!' } });
      fireEvent.submit(emailInput.closest('form'));

      await vi.advanceTimersByTimeAsync(2600);
      expect(getUserSpy).toHaveBeenCalledWith(false);
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps compact workflow diagram nodes inside default desktop viewport bounds', () => {
    const emptyGraph = createEmptyWorkflowGraph();
    const maxEmptyRight = Math.max(...emptyGraph.nodes.map((n) => n.position.x + NODE_WIDTH));
    expect(maxEmptyRight).toBeLessThanOrEqual(700);

    const webhookGraph = convertActionToWorkflowGraph({
      webhookUrl: 'https://n8n.wapro.ai/webhook/test',
    });
    const maxWebhookRight = Math.max(...webhookGraph.nodes.map((n) => n.position.x + NODE_WIDTH));
    expect(maxWebhookRight).toBeLessThanOrEqual(700);
  });

  it('aligns sidebar header and tablist heights to h-12 in Layout', () => {
    vi.spyOn(commonUtils, 'loadVersionInfo').mockResolvedValue({});
    const { container } = render(
      <TranslationProvider>
        <ThemeProvider>
          <Layout
            currentPage="settings"
            onPageChange={() => {}}
            onClose={() => {}}
            pagePermissions={{ settings: true, credentials: true, plugins: true }}
          >
            <div>Settings Content</div>
          </Layout>
        </ThemeProvider>
      </TranslationProvider>,
    );

    const sidebarHeader = container.querySelector('nav[aria-label="WA Pro"] > div');
    const tablist = screen.getByRole('tablist');
    expect(sidebarHeader?.className).toContain('h-12');
    expect(tablist.parentElement.className).toContain('h-12');
  });

  it('translates error.route.notFound cleanly and suppresses unauthenticated plugin probe requests', async () => {
    render(<ApiErrorToast />);
    window.dispatchEvent(
      new CustomEvent('api:error', {
        detail: { status: 404, code: 404, message: 'error.route.notFound' },
      }),
    );

    expect(
      await screen.findByText(enBilling.apiErrorRouteNotFound),
    ).toBeTruthy();
    expect(screen.queryByText('error.route.notFound')).toBeNull();

    vi.spyOn(apiClient, 'getAuthToken').mockReturnValue(null);
    const reqSpy = vi.spyOn(apiClient, 'request');
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

    await expect(
      pluginService.callPluginWebhook(
        { id: 'zoho', name: 'zoho', webhookUrl: '/user/plugin/zoho', enabled: true },
        '123@c.us',
        { suppressErrorToast: true },
      ),
    ).rejects.toThrow();

    expect(reqSpy).not.toHaveBeenCalled();
    expect(
      dispatchSpy.mock.calls.some(([ev]) => ev?.type === 'api:error'),
    ).toBe(false);
    await expect(
      webhookService.callWebhook({ url: '/user/plugin/zoho', method: 'GET', suppressErrorToast: true }),
    ).rejects.toThrow();
  });
});
