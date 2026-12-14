import { afterEach, expect, it, vi } from 'vitest';
import { PluginManager } from '../../content/services/smartReply/managers/PluginManager';

const enabledPlugins = [
  { id: 'contract', name: 'contract', position: 'below-name', content: { name: 'FR:123' }, icon: 'https://example.com/icon.png' },
  { id: 'billing', name: 'billing', position: 'below-name', content: { name: 'no overdue' }, icon: 'https://example.com/icon.png' },
];

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it('renders contract and billing below the header without the legacy contact element', async () => {
  document.body.innerHTML = '<div id="main"><header><span>Driver</span></header></div>';
  const manager = new PluginManager();
  vi.spyOn(manager, 'getEnabledPluginsFromIframe').mockResolvedValue({ enabledPlugins });

  await manager.displayPluginsInChat();

  const badges = document.querySelectorAll('#main header + .wa-plugins-container .wa-plugin-badge');
  expect(Array.from(badges, badge => badge.textContent)).toEqual(['FR:123', 'no overdue']);
});

it('discards plugin results when the chat changes during the request', async () => {
  document.body.innerHTML = '<div id="main"><header></header></div>';
  const manager = new PluginManager();
  let resolvePlugins!: (value: { enabledPlugins: typeof enabledPlugins }) => void;
  vi.spyOn(manager, 'getEnabledPluginsFromIframe').mockReturnValue(new Promise(resolve => {
    resolvePlugins = resolve;
  }));

  const pendingDisplay = manager.displayPluginsInChat();
  manager.clearAllPlugins();
  resolvePlugins({ enabledPlugins });
  await pendingDisplay;

  expect(document.querySelector('.wa-plugins-container')).toBeNull();
});
