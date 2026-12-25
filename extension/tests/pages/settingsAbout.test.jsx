import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ canUpdate: true, versionInfo: null }));
vi.mock('../../src/hooks/useTranslation', () => ({ useTranslation: () => ({ t: key => key, currentLanguage: 'en' }) }));
vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ theme: 'light', changeTheme: () => {} }) }));
vi.mock('../../src/contexts/NotificationContext', () => ({ useNotification: () => ({ showToast: () => {} }) }));
vi.mock('../../src/contexts/ExtensionPermissionContext', () => ({ useExtensionPermissions: () => ({ hasOperation: () => state.canUpdate }) }));
vi.mock('../../src/components/ui/LanguageSelector', () => ({ InterfaceLanguageSelector: () => null }));
vi.mock('../../src/components/sync/SyncTimeManager', () => ({ default: () => null }));
vi.mock('../../src/pages/Settings/hooks/useSettings', () => ({
  CHAT_BUTTONS: [],
  useSettings: () => ({ loading: false, business: { role: '', workContent: '' }, chatButtons: {}, versionInfo: state.versionInfo }),
}));
import Settings from '../../src/pages/Settings';

afterEach(cleanup);

it('shows the version and the build time without opening anything', () => {
  state.versionInfo = { version: '1.2.3', buildTime: '2030-06-12T12:00:00.000Z' };
  render(<Settings />);
  expect(screen.getByText('1.2.3')).toBeTruthy();
  expect(screen.getByText(/Jun 12, 2030/)).toBeTruthy();
  expect(screen.getByRole('button', { name: /spAdvanced/ })).toBeTruthy();
});

it('shows them to a member who cannot change settings, and dashes while they are unknown', () => {
  state.canUpdate = false;
  state.versionInfo = null;
  render(<Settings />);
  expect(screen.getAllByText('—')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: /spAdvanced/ })).toBeNull();
});
