import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AccountCover from '../../src/components/AccountCover';
import ConnectionBanner from '../../src/components/ConnectionBanner';
import { setConnection, setCover } from '../../src/services/access';
import { appStartupManager } from '../../src/services/appStartupManager';
import { authService } from '../../src/services/authService';
import { setOpenNumber } from '../../src/services/auth/sessionStore';
import en from '../../src/i18n/locales/en/billing';
import es from '../../src/i18n/locales/es/billing';
import pt from '../../src/i18n/locales/pt/billing';
import zh from '../../src/i18n/locales/zh/billing';

vi.mock('../../src/hooks/useTranslation', () => ({
  useTranslation: () => ({ t: (key, values) => (values?.account ? `${key}: ${values.account}` : key) }),
}));

const number = '15550000007@c.us';
const buttons = () => screen.queryAllByRole('button').map((button) => button.textContent);
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
let events;
const onEvent = (event) => events.push([event.type, event.detail]);

beforeEach(() => {
  events = [];
  setOpenNumber(number);
  vi.spyOn(authService, 'getAccountName').mockReturnValue('ana@example.com');
  for (const type of ['billing:open-upgrade', 'billing:open-auth']) window.addEventListener(type, onEvent);
});
afterEach(() => {
  cleanup();
  for (const type of ['billing:open-upgrade', 'billing:open-auth']) window.removeEventListener(type, onEvent);
  setCover(null);
  setConnection('none');
  setOpenNumber(null);
  vi.restoreAllMocks();
});

describe('the page instead of the content', () => {
  const open = (cover, mayBuySeats = false) => {
    setCover(cover);
    const onClose = vi.fn();
    render(<AccountCover cover={cover} mayBuySeats={mayBuySeats} onClose={onClose} />);
    return onClose;
  };

  it.each([
    ['SEAT_LIMIT_REACHED', 'authSeatsFull'],
    ['SEAT_DISABLED', 'authSeatDisabled'],
    ['WHATSAPP_MISMATCH', 'authWhatsAppMismatch'],
    ['WORKSPACE_INACTIVE', 'authWorkspaceInactive'],
  ])('says why for %s, and what stops', (cover, text) => {
    open(cover);
    expect(screen.getByRole('heading', { name: 'accessRefusedTitle' })).toHaveFocus();
    expect(screen.getByText(`${text}: ana@example.com`)).toBeInTheDocument();
    expect(screen.getByText('accessStopped')).toBeInTheDocument();
    expect(buttons()).toEqual(['accountEmailRetry', 'accessOtherAccount', 'billingSignOut']);
  });

  it('offers more seats only to the owner of a full workspace', () => {
    open('SEAT_LIMIT_REACHED', true);
    press('accessBuySeats');
    expect(events).toEqual([['billing:open-upgrade', { code: 'SEAT_LIMIT_REACHED' }]]);
    cleanup();
    open('SEAT_DISABLED', true);
    expect(buttons()).not.toContain('accessBuySeats');
  });

  it('tries again, and says so when it is still refused', async () => {
    let answer;
    const tries = vi.spyOn(appStartupManager, 'tryToConnect').mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    open('SEAT_LIMIT_REACHED');
    press('accountEmailRetry');
    expect(screen.getByRole('button', { name: 'accountEmailRetry' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'billingSignOut' })).toBeDisabled();
    await act(async () => answer());
    expect(screen.getByRole('status')).toHaveTextContent('accessStillRefused');
    press('accountEmailRetry');
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(tries).toHaveBeenCalledTimes(2);
  });

  it('signs in with another account, or out', () => {
    const logout = vi.spyOn(authService, 'logout').mockImplementation(() => {});
    const onClose = open('WHATSAPP_MISMATCH');
    press('accessOtherAccount');
    expect(events).toMatchObject([['billing:open-auth', { mode: 'login' }]]);
    expect(logout).not.toHaveBeenCalled();
    press('billingSignOut');
    expect(logout).toHaveBeenCalledExactlyOnceWith();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('leaves the panel with Escape, wherever the focus is, but not under an open dialog', () => {
    const onClose = open('SEAT_LIMIT_REACHED', true);
    fireEvent.keyDown(document.body, { key: 'a' });
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    // The dialog closes itself with the same key.
    dialog.addEventListener('keydown', () => dialog.remove());
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(dialog.isConnected).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    cleanup();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(['<dialog open></dialog>', '<div class="fixed inset-0"></div>'])('stays with Escape under %s', (html) => {
    const onClose = open('SEAT_LIMIT_REACHED', true);
    const holder = document.body.appendChild(document.createElement('div'));
    holder.innerHTML = html;
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    holder.remove();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('goes back only to a sign-in that is there', () => {
    const giveUp = vi.spyOn(appStartupManager, 'giveUpSignIn').mockResolvedValue();
    vi.spyOn(authService, 'hasFormerSession').mockReturnValue(true);
    open('SEAT_LIMIT_REACHED');
    press('accessGoBack');
    expect(giveUp).toHaveBeenCalledExactlyOnceWith({ id: number });
  });

  it('can only be reloaded after a change in another tab', () => {
    vi.spyOn(authService, 'hasFormerSession').mockReturnValue(true);
    open('CHANGED_ELSEWHERE', true);
    expect(screen.getByRole('heading', { name: 'accessChangedTitle' })).toBeInTheDocument();
    expect(buttons()).toEqual(['accessReload']);
  });
});

describe('while an account is connected or opened', () => {
  const open = (cover, connection) => {
    setCover(cover);
    setConnection(connection);
    render(<AccountCover cover={cover} />);
  };

  it.each([['connecting', number], ['waiting', null]])('offers nothing before there is an answer (%s, number %s)', (connection, id) => {
    setOpenNumber(id);
    open('CONNECTING', connection);
    expect(screen.getByRole('heading', { name: 'accessConnectingTitle' })).toBeInTheDocument();
    expect(screen.getByText('accessConnecting: ana@example.com')).toBeInTheDocument();
    expect(buttons()).toEqual(id ? ['accessOtherAccount', 'billingSignOut'] : []);
  });

  it('can be tried again while the server does not answer, or left', () => {
    vi.spyOn(authService, 'hasFormerSession').mockReturnValue(true);
    open('CONNECTING', 'waiting');
    expect(screen.getByText('accessWaiting')).toBeInTheDocument();
    expect(buttons()).toEqual(['accountEmailRetry', 'accessOtherAccount', 'accessGoBack', 'billingSignOut']);
  });

  it('goes on with the question about the seat', () => {
    const ask = vi.spyOn(appStartupManager, 'askAgain').mockImplementation(() => {});
    open('CONNECTING', 'asked');
    expect(screen.getByText('accessAsked')).toBeInTheDocument();
    press('accessContinue');
    expect(ask).toHaveBeenCalledOnce();
  });

  it('has nothing to decide while the panel is loaded again', () => {
    open('SWITCHING', 'connected');
    expect(screen.getByRole('heading', { name: 'accessSwitchingTitle' })).toBeInTheDocument();
    expect(screen.getByText('accessSwitching: ana@example.com')).toBeInTheDocument();
    expect(screen.queryByText('accessStopped')).not.toBeInTheDocument();
    expect(buttons()).toEqual([]);
  });
});

describe('when the sign-in could not be saved', () => {
  it('can only be left', () => {
    const logout = vi.spyOn(authService, 'logout').mockImplementation(() => {});
    setCover('NOT_SAVED');
    setConnection('connecting');
    render(<AccountCover cover="NOT_SAVED" />);
    expect(screen.getByRole('heading', { name: 'accessNotSavedTitle' })).toBeInTheDocument();
    expect(screen.getByText('accessNotSaved: ana@example.com')).toBeInTheDocument();
    expect(buttons()).toEqual(['billingSignOut']);
    press('billingSignOut');
    expect(logout).toHaveBeenCalledOnce();
  });
});

describe('the line above the content', () => {
  it.each(['none', 'connecting', 'connected'])('is not there while the account is %s', (connection) => {
    setConnection(connection);
    render(<ConnectionBanner />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('says that the server is asked again, and asks it now', async () => {
    render(<ConnectionBanner />);
    act(() => setConnection('waiting'));
    expect(screen.getByRole('status')).toHaveTextContent('accessWaiting');
    const tries = vi.spyOn(appStartupManager, 'tryToConnect').mockImplementation(async () => setConnection('connected'));
    await act(async () => press('accountEmailRetry'));
    expect(tries).toHaveBeenCalledOnce();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('goes on with the question about the seat, or gives up', () => {
    const ask = vi.spyOn(appStartupManager, 'askAgain').mockImplementation(() => {});
    const giveUp = vi.spyOn(appStartupManager, 'giveUpSignIn').mockResolvedValue();
    setConnection('asked');
    render(<ConnectionBanner />);
    // Only the text is read out when it changes.
    expect(screen.getByRole('status').textContent).toBe('accessAsked');
    expect(buttons()).toEqual(['accessContinue', 'cancel']);
    press('accessContinue');
    expect(ask).toHaveBeenCalledOnce();
    expect(giveUp).not.toHaveBeenCalled();
    press('cancel');
    expect(giveUp).toHaveBeenCalledExactlyOnceWith({ id: number });
  });
});

it('has every text in each language', () => {
  const keys = ['authSeatsFull', 'authSeatDisabled', 'authWhatsAppMismatch', 'authWorkspaceInactive', 'accessRefusedTitle', 'accessStopped',
    'accessStillRefused', 'accessBuySeats', 'accessOtherAccount', 'accessGoBack', 'accessChangedTitle', 'accessChangedElsewhere', 'accessReload',
    'accessWaiting', 'accessAsked', 'accessContinue', 'accountEmailRetry', 'billingSignOut', 'accessConnectingTitle', 'accessConnecting', 'accessSwitchingTitle', 'accessSwitching',
    'accessStartedEmpty', 'authContentBefore', 'accessNotSavedTitle', 'accessNotSaved', 'startErrorTitle', 'startErrorBody'];
  for (const texts of [en, es, pt, zh]) expect(keys.filter((key) => !texts[key])).toEqual([]);
});
