import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import StartError from '../../src/components/StartError';
import { shownError } from '../../src/utils/failureText';
import * as accountDatabase from '../../src/services/accountDatabase';

const reload = vi.fn();
beforeEach(() => vi.stubGlobal('location', { ...window.location, reload }));
afterEach(() => {
  cleanup();
  reload.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('can only be loaded again when the first database does not open', () => {
  render(<StartError error={new Error('disk')} number="1@c.us" />);
  expect(screen.getByRole('alert')).toHaveTextContent('disk');
  expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['Reload']);
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
  expect(reload).toHaveBeenCalledOnce();
});

it.each([[true], [false]])('can sign out when the database of the account does not open (saved: %s)', async (saved) => {
  const leave = vi.spyOn(accountDatabase, 'leaveAccountDatabase');
  if (saved) leave.mockResolvedValue(); else leave.mockRejectedValue(new Error('disk'));
  render(<StartError error={new accountDatabase.AccountDatabaseError(new Error('disk'))} number="1@c.us" />);
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  expect(leave).toHaveBeenCalledExactlyOnceWith('1@c.us');
});

it('does not ask for more space when the WhatsApp account was not found', () => {
  render(<StartError error={shownError('The WhatsApp account was not found.')} number={null} />);
  expect(screen.getByRole('heading')).toHaveTextContent('No WhatsApp account found');
  expect(screen.getByRole('alert')).not.toHaveTextContent('space');
});
