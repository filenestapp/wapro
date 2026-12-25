import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import NewDatabaseNotice from '../../src/components/NewDatabaseNotice';
import { STARTED_EMPTY_KEY } from '../../src/services/accountDatabase';
import { settingService } from '../../src/services/settingService';
import { closeUserDatabase, db, initializeDatabase } from '../../src/utils/database';

vi.mock('../../src/hooks/useTranslation', () => ({ useTranslation: () => ({ t: (key) => key }) }));

const id = 'notice@c.us';
beforeEach(() => initializeDatabase(id));
afterEach(async () => {
  cleanup();
  await db.settings.clear();
  await closeUserDatabase(id);
});

it('is there until it is closed', async () => {
  await db.settings.put({ key: STARTED_EMPTY_KEY, value: true });
  render(<NewDatabaseNotice />);
  expect(await screen.findByRole('status')).toHaveTextContent('accessStartedEmpty');
  fireEvent.click(screen.getByRole('button', { name: 'close' }));
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  await waitFor(async () => expect(await db.settings.get(STARTED_EMPTY_KEY)).toBeUndefined());
});

it('is not there in the first database', async () => {
  const read = vi.spyOn(settingService, 'getSetting');
  render(<NewDatabaseNotice />);
  await act(async () => { await read.mock.results[0].value; });
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});
