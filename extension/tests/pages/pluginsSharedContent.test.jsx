import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TranslationProvider } from '../../src/hooks/useTranslation';
import { ExtensionPermissionProvider } from '../../src/contexts/ExtensionPermissionContext';
import { defaultExtensionOperations, defaultExtensionPages } from '../../src/config/extensionPermissions';
import Plugins from '../../src/pages/Plugins';
import { SHARED_CONTENT_EVENT } from '../../src/services/appStartupManager';
import { integrationService } from '../../src/services/integrationService';
import { pluginService } from '../../src/services/pluginService';
import { settingService } from '../../src/services/settingService';
import { translations } from '../../src/i18n/translations';

const en = translations.en;
const allTrue = (map) => Object.fromEntries(Object.keys(map).map((key) => [key, true]));
const plugin = { id: 'p', name: 'Shared CRM', icon: 'Puzzle', actionId: 'act-1', scope: 'individual', position: 'below-name', enabled: true };

describe('shared content that arrives while the Plugins page is open', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('is listed without closing the form or losing what is typed in it', async () => {
    vi.spyOn(settingService, 'getSetting').mockResolvedValue('en');
    vi.spyOn(integrationService, 'listActions').mockResolvedValue([]);
    const list = vi.spyOn(pluginService, 'getPlugins').mockResolvedValue([]);
    await act(async () => {
      render(
        <TranslationProvider>
          <ExtensionPermissionProvider pagePermissions={allTrue(defaultExtensionPages)} operationPermissions={allTrue(defaultExtensionOperations)}>
            <Plugins />
          </ExtensionPermissionProvider>
        </TranslationProvider>,
      );
    });
    fireEvent.change(screen.getByPlaceholderText(en.searchPlugins), { target: { value: 'crm' } });
    fireEvent.click(screen.getAllByRole('button', { name: en.addPlugin })[0]);
    const typed = screen.getByPlaceholderText(en.enterPluginName);
    fireEvent.change(typed, { target: { value: 'Not saved yet' } });

    let answer;
    list.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    act(() => { window.dispatchEvent(new CustomEvent(SHARED_CONTENT_EVENT, { detail: { changed: true } })); });
    expect(typed).toBeInTheDocument();
    await act(async () => answer([plugin]));
    expect(typed).toBeInTheDocument();
    expect(typed).toHaveValue('Not saved yet');
    expect(screen.getByDisplayValue('crm')).toBeInTheDocument();
    expect(screen.getByText('Shared CRM')).toBeInTheDocument();
  });
});
