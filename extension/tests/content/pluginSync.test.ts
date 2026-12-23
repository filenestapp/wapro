import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PluginManager } from '../../content/services/smartReply/managers/PluginManager';

let posted: any[];

beforeEach(() => {
  posted = [];
  vi.spyOn(window, 'postMessage').mockImplementation((message: any) => { posted.push(message); });
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function openTooltip() {
  const badge = document.body.appendChild(document.createElement('span'));
  const manager = new PluginManager();
  manager.initialize('111@c.us');
  manager.showPluginTooltip(badge, { content: 'Text', link: 'https://crm.example', sync: true }, 'crm');
  const button = [...document.querySelectorAll('button')].find((item) => item.textContent?.includes('Sync'))!;
  button.click();
  return button;
}

const answer = (payload: any, requestId = posted.at(-1).requestId) =>
  window.dispatchEvent(new MessageEvent('message', { data: { type: 'SYNC_TO_PLUGIN_RESPONSE', requestId, payload } }));

it('shows success only after the plugin accepted the contact', async () => {
  const button = openTooltip();
  expect(posted.at(-1)).toMatchObject({ type: 'SYNC_TO_PLUGIN', payload: { pluginId: 'crm', chatId: '111@c.us' } });
  answer({ success: true }, 'another-request');
  await Promise.resolve();
  expect(button.disabled).toBe(true);
  expect(button.textContent).toBe('Syncing…');

  answer({ success: true });
  await vi.waitFor(() => expect(button.textContent).toBe('✓ Synced!'));
  expect(button.disabled).toBe(false);
});

it('shows the reason as text when the sync failed, and allows another try', async () => {
  const button = openTooltip();
  answer({ success: false, error: 'Several contacts <b>match</b>' });
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
  expect(document.querySelector('[role="alert"]')!.textContent).toBe('Sync failed. Several contacts <b>match</b>');
  expect(button.textContent).toBe('🔄 Sync');

  button.click();
  expect(document.querySelector('[role="alert"]')).toBeNull();
  answer({ success: true });
  await vi.waitFor(() => expect(button.textContent).toBe('✓ Synced!'));
});
