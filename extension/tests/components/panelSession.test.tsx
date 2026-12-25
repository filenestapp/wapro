import { chatListSyncManager } from '../../src/services/sync/chatListSyncManager';
import { savedToken, saveSession } from '../helpers/session';
import React, { StrictMode } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../../src/App';
import { appStartupManager } from '../../src/services/appStartupManager';
import { authService } from '../../src/services/authService';
import { APIError, apiClient } from '../../src/services/apiClient';
import { seatRefusalKey } from '../../src/services/auth/seatRefusal';
import { whatsappService } from '../../src/services/whatsapp';
import { websocketService } from '../../src/services/websocketService';
import { settingService } from '../../src/services/settingService';
import { hybridDataProvider } from '../../src/services/dataProvider';
import { timeBasedReplyService } from '../../src/services/timeBasedReplyService';
import { contactService } from '../../src/services/contactService';
import { translationUtil } from '../../src/utils/translation';
import * as syncSettings from '../../src/services/syncTimeManager';
import * as db from '../../src/utils/database';
import * as badge from '../../src/utils/functions';
import * as crash from '../../src/utils/crashLogger';

vi.mock('../../src/pages/Today/index', async () => {
  const { useTranslation } = await import('../../src/hooks/useTranslation');
  return { default: function TestPage() {
    const { changeLanguage } = useTranslation();
    return <button onClick={() => changeLanguage('es')}>Change locale</button>;
  } };
});
vi.mock('../../src/services/scheduledCampaignManager', () => ({
  createScheduledCampaignManager: () => ({ start: vi.fn() }),
}));
vi.mock('../../src/services/workflowSchedulerService', () => ({
  default: { start: vi.fn(), stop: vi.fn() },
}));

const seat = { id: 'fixture@c.us', name: 'Fixture' };
const session = {
  user: { id: 42, externalId: seat.id }, tenant: { id: 8 },
  expiresAt: Math.floor(Date.now() / 1000) + 86400,
};
const requests: string[] = [];
let apiReady = false;
let releaseLanguage: () => void;
const bindCount = () => requests.filter(path => path.endsWith('/auth/bind-whatsapp')).length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({matches:false,addEventListener() {},removeEventListener() {}}));
  window.history.replaceState(null, '', '/?desktop=true&userId=fixture%40c.us');
  vi.spyOn(websocketService, 'disconnect').mockImplementation(() => {});
  vi.spyOn(websocketService, 'connect').mockResolvedValue(undefined as any);
  authService.logout();
  localStorage.clear();
  saveSession({ ...session, token: 'fixture-access', refreshToken: 'fixture-refresh' }, seat.id);
  vi.spyOn(syncSettings, 'isCloudSyncEnabled').mockResolvedValue(false);
  vi.spyOn(db, 'initializeDatabase').mockResolvedValue(undefined as any);
  vi.spyOn(db, 'getCurrentDatabase').mockReturnValue({} as any);
  vi.spyOn(crash, 'attachCrashLoggerToDB').mockResolvedValue(undefined as any);
  vi.spyOn(translationUtil, 'initialize').mockResolvedValue(undefined);
  vi.spyOn(badge, 'GetTodoBadgeCount').mockResolvedValue({pendingCount:0, overdueCount:0});
  vi.spyOn(timeBasedReplyService,'getActiveTimeBasedReplies').mockResolvedValue([]);
  vi.spyOn(hybridDataProvider.knowledge, 'list').mockResolvedValue([]);
  vi.spyOn(whatsappService,'getCurrentUser').mockResolvedValue(seat as any);
  vi.spyOn(whatsappService,'getAllContacts').mockResolvedValue([]);
  vi.spyOn(contactService,'syncWhatsAppContacts').mockResolvedValue({syncedCount:0,addedCount:0});
  vi.spyOn(whatsappService,'sendToContent').mockImplementation(() => {});
  const savedLocale = new Promise<string>(resolve => { releaseLanguage = () => resolve('zh'); });
  vi.spyOn(settingService, 'getSetting').mockImplementation(async (key, fallback) =>
    key === 'language' ? savedLocale : fallback);
  vi.spyOn(settingService, 'setSetting').mockResolvedValue({} as any);
  requests.length = 0;
  apiReady = false;
  vi.stubGlobal('fetch', async (url: string) => {
    const path = new URL(url).pathname;
    requests.push(path);
    if (path.endsWith('/auth/bind-whatsapp')) {
      await new Promise(resolve => setTimeout(resolve, 100));
      if (!apiReady) throw new TypeError('Failed to fetch');
      return Response.json({ code: 0, data: { ...session, token: 'bound', permissions: {} } });
    }
    return Response.json({ code: 0, data: {} });
  });
  // The desktop bridge can deliver ready before the asynchronous locale resolves.
  whatsappService.handleStatusChange({ payload: { ready: true, user: seat } } as any);
});

afterEach(() => {
  cleanup();
  authService.cleanup();
  authService.logout();
  apiClient.setUnauthorizedHandler(null);
  localStorage.clear();
  vi.clearAllTimers();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it.each([true, false])('keeps a single startup through locale changes (API online: %s)', async online => {
  apiReady = online;
  const init = vi.spyOn(appStartupManager, 'initialize');
  const on = vi.spyOn(whatsappService, 'on');
  const off = vi.spyOn(whatsappService, 'off');
  const view = render(<StrictMode><App /></StrictMode>);
  await advance(10);
  expect(bindCount()).toBe(0);
  await act(async () => { releaseLanguage(); });
  await advance(200);
  expect(init).toHaveBeenCalledTimes(1);
  expect(appStartupManager.getState().authStatus).toBe(online ? 'online' : 'offline');
  expect(appStartupManager.getState().isInitialized).toBe(true);
  expect(screen.getByRole('button', { name: '退出登录' })).toBeTruthy();
  expect(bindCount()).toBe(1);
  expect(savedToken(seat.id)).toBe(online ? 'bound' : 'fixture-access');
  await act(async () => { screen.getByText('Change locale').click(); });
  await advance(10);
  expect(init).toHaveBeenCalledTimes(1);
  apiReady = true;
  await advance(30_200);
  expect(appStartupManager.getState().authStatus).toBe('online');
  expect(savedToken(seat.id)).toBe('bound');
  expect(bindCount()).toBe(online ? 1 : 2);
  expect(requests.some(p => p.endsWith('/auth/identify'))).toBe(false);
  expect(websocketService.connect).toHaveBeenCalledTimes(1);
  expect(requests.some(p => p.endsWith('/billing/subscription'))).toBe(true);
  expect(requests.some(p => p.endsWith('/auth/permissions'))).toBe(true);
  view.unmount();
  for (const [event, handler] of on.mock.calls) {
    if (event === 'ready' || event === 'status-changed') expect(off).toHaveBeenCalledWith(event, handler);
  }
});

it('accepts a late bridge event once and keeps an in-flight bind through a language switch', async () => {
  apiReady = true;
  whatsappService.handleStatusChange({ payload: { ready: false } } as any);
  const view = render(<StrictMode><App /></StrictMode>);
  await act(async () => { releaseLanguage(); });
  await advance(5);
  expect(bindCount()).toBe(0);
  await act(async () => {
    whatsappService.handleStatusChange({ payload: { ready: true, user: seat } } as any);
    whatsappService.handleStatusChange({ payload: { ready: true, user: seat } } as any);
  });
  await advance(5);
  expect(bindCount()).toBe(1);
  await act(async () => { screen.getByText('Change locale').click(); });
  await advance(150);
  expect(appStartupManager.getState().authStatus).toBe('online');
  expect(bindCount()).toBe(1);
  expect(websocketService.connect).toHaveBeenCalledOnce();
  view.unmount();
});

it('asks for the state, because the desktop app does not report it again after a reload', async () => {
  whatsappService.handleStatusChange({ payload: { ready: false } } as any);
  const ask = vi.spyOn(whatsappService, 'checkStatus').mockResolvedValue({ ready: false } as any);
  const view = render(<App />);
  await act(async () => { releaseLanguage(); });
  await advance(5);
  expect(ask).toHaveBeenCalled();
  view.unmount();
});

it('cancels an offline retry on real panel unmount', async () => {
  const view = render(<StrictMode><App /></StrictMode>);
  await act(async () => { releaseLanguage(); });
  await advance(200);
  expect(bindCount()).toBe(1);
  view.unmount();
  apiReady = true;
  await advance(31_000);
  expect(bindCount()).toBe(1);
  expect(websocketService.connect).not.toHaveBeenCalled();
});

it('asks in the panel when a later bind would take one more seat', async () => {
  apiReady = true;
  const view = render(<StrictMode><App /></StrictMode>);
  await act(async () => { releaseLanguage(); });
  await advance(200);
  vi.spyOn(authService, 'bindWhatsApp').mockRejectedValue(new APIError('ask', 409, 'SEAT_CONFIRMATION_REQUIRED', { seatsUsed: 1 }, false));
  const stopped = vi.spyOn(chatListSyncManager, 'stopInterval');
  vi.mocked(websocketService.disconnect).mockClear();
  const opened = vi.fn();
  window.addEventListener('billing:open-auth', opened);
  let recovered;
  await act(async () => { recovered = await (apiClient as any).unauthorizedHandler(); });
  window.removeEventListener('billing:open-auth', opened);
  expect(recovered).toBe(false);
  expect(authService.isAuthenticated()).toBe(true);
  expect(opened).toHaveBeenCalledOnce();
  expect(opened.mock.calls[0][0].detail.seatQuestion).toMatchObject({ seatsUsed: 1 });
  // Local until the answer, and no other request asks again.
  expect(appStartupManager.getState().authStatus).toBe('offline');
  expect(authService.getState().isOnline).toBe(false);
  await act(async () => { recovered = await (apiClient as any).unauthorizedHandler(); });
  expect(recovered).toBe(false);
  expect(authService.bindWhatsApp).toHaveBeenCalledOnce();
  expect(stopped).toHaveBeenCalled();
  expect(websocketService.disconnect).toHaveBeenCalled();
  requests.length = 0;
  await advance(120_000);
  expect(requests).toEqual([]);
  view.unmount();
});

it('does not ask for an account that has signed out meanwhile', async () => {
  apiReady = true;
  const view = render(<StrictMode><App /></StrictMode>);
  await act(async () => { releaseLanguage(); });
  await advance(200);
  vi.spyOn(authService, 'bindWhatsApp').mockImplementation(async () => {
    authService.logout();
    throw new APIError('ask', 409, 'SEAT_CONFIRMATION_REQUIRED', { seatsUsed: 1 }, false);
  });
  const opened = vi.fn();
  window.addEventListener('billing:open-auth', opened);
  await act(async () => { await (apiClient as any).unauthorizedHandler(); });
  window.removeEventListener('billing:open-auth', opened);
  expect(opened).not.toHaveBeenCalled();
  view.unmount();
});

it.each(['SEAT_DISABLED', 'WHATSAPP_MISMATCH'])('signs out and opens the sign-in form when a later bind answers %s', async code => {
  apiReady = true;
  const view = render(<StrictMode><App /></StrictMode>);
  await act(async () => { releaseLanguage(); });
  await advance(200);
  expect(authService.isAuthenticated()).toBe(true);
  vi.spyOn(authService, 'bindWhatsApp').mockRejectedValue(new APIError('refused', 409, code, null, false));
  const giveUp = vi.spyOn(appStartupManager, 'giveUpSignIn');
  const opened = vi.fn();
  window.addEventListener('billing:open-auth', opened);
  let recovered;
  await act(async () => { recovered = await (apiClient as any).unauthorizedHandler(); });
  window.removeEventListener('billing:open-auth', opened);
  expect(recovered).toBe(false);
  expect(authService.isAuthenticated()).toBe(false);
  expect(opened).toHaveBeenCalledOnce();
  expect(opened.mock.calls[0][0].detail).toEqual({ mode: 'login', noticeKey: seatRefusalKey({ code }) });
  expect(giveUp).toHaveBeenCalledOnce();
  view.unmount();
});
