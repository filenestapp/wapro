import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PluginManager } from '../../content/services/smartReply/managers/PluginManager';
import { MainUI } from '../../content/services/ui/MainUI';

let toPanel: ReturnType<typeof vi.fn>;
let panel: Window;

beforeEach(() => {
  const mainUI = MainUI.getInstance();
  mainUI.iframe = document.body.appendChild(document.createElement('iframe'));
  mainUI.iframeReady = true;
  mainUI.setAppReady(true);
  panel = mainUI.iframe.contentWindow!;
  toPanel = vi.fn();
  panel.postMessage = toPanel as any;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  MainUI.getInstance().iframe = null;
  document.body.replaceChildren();
});

const manager = PluginManager.getInstance();

function openTooltip(pluginId = 'crm') {
  manager.initialize('111@c.us');
  const badge = document.body.appendChild(document.createElement('span'));
  manager.showPluginTooltip(badge, { content: 'Text', link: 'https://crm.example', sync: true }, pluginId);
  const tooltip = document.getElementById(`wa-plugin-tooltip-${pluginId}`)!;
  const button = [...tooltip.querySelectorAll('button')].find((item) => item.textContent?.includes('Sync'))!;
  return { tooltip, button, alert: () => tooltip.querySelector('[role="alert"]')?.textContent };
}

const requests = () => toPanel.mock.calls.map(([message]) => message).filter(({ type }) => type === 'SYNC_TO_PLUGIN');
const fromWindow = (source: Window, data: any) => window.dispatchEvent(new MessageEvent('message', { data, source }));
const answer = (payload: any, requestId = requests().at(-1).requestId, source = panel) =>
  fromWindow(source, { type: 'SYNC_TO_PLUGIN_RESPONSE', requestId, payload });

/** Counts the message listeners a sync adds and removes. */
function countListeners() {
  let open = 0;
  const { addEventListener, removeEventListener } = window;
  vi.spyOn(window, 'addEventListener').mockImplementation((...args: any) => {
    if (args[0] === 'message') open++;
    return (addEventListener as any).apply(window, args);
  });
  vi.spyOn(window, 'removeEventListener').mockImplementation((...args: any) => {
    if (args[0] === 'message') open--;
    return (removeEventListener as any).apply(window, args);
  });
  return () => open;
}

it('asks the panel, and shows success only after the plugin accepted the contact', async () => {
  const { button } = openTooltip();
  button.click();
  expect(requests()).toEqual([expect.objectContaining({ payload: { pluginId: 'crm', chatId: '111@c.us' } })]);
  answer({ success: true }, 'another-request');
  answer({ success: true }, undefined, window);
  await Promise.resolve();
  expect(button.disabled).toBe(true);
  expect(button.textContent).toBe('Syncing…');

  answer({ success: true });
  await vi.waitFor(() => expect(button.textContent).toBe('✓ Synced!'));
  expect(button.disabled).toBe(false);
});

it('shows the reason as text when the sync failed, and allows another try', async () => {
  const { button, alert } = openTooltip();
  button.click();
  answer({ success: false, error: 'Several contacts <b>match</b>' });
  await vi.waitFor(() => expect(alert()).toBe('Several contacts <b>match</b>'));
  expect(button.textContent).toBe('🔄 Sync');

  button.click();
  expect(alert()).toBeUndefined();
  answer({ success: false });
  await vi.waitFor(() => expect(alert()).toBe('Not synced.'));
});

it('goes through the desktop bridge in the desktop app', async () => {
  document.documentElement.dataset.waProDesktop = 'true';
  try {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    const { button } = openTooltip();
    button.click();
    const sent = post.mock.calls.map(([data]: any) => data).find((data) => data.message?.type === 'SYNC_TO_PLUGIN');
    expect(sent).toMatchObject({ channel: 'WA_PRO_DESKTOP_BRIDGE', type: 'PANEL_MESSAGE' });
    answer({ success: true }, sent.message.requestId, window);
    await vi.waitFor(() => expect(button.textContent).toBe('✓ Synced!'));
  } finally {
    delete document.documentElement.dataset.waProDesktop;
  }
});

it('lets an earlier success not touch the next try', async () => {
  vi.useFakeTimers();
  const { button } = openTooltip();
  button.click();
  answer({ success: true });
  await vi.advanceTimersByTimeAsync(1000);
  expect(button.style.background).toBe('rgb(144, 238, 144)');
  button.click();
  await vi.advanceTimersByTimeAsync(1500);
  expect(button.textContent).toBe('Syncing…');
  answer({ success: false, error: 'No' });
  await vi.advanceTimersByTimeAsync(0);
  expect(button.style.background).toBe('rgb(240, 240, 240)');
});

it('gives up after a while, and when the panel restarts', async () => {
  vi.useFakeTimers();
  const { button, alert } = openTooltip();
  button.click();
  await vi.advanceTimersByTimeAsync(310000);
  expect(alert()).toBe('No result arrived in time. It may have run already. Check first, then decide whether to run it again');

  button.click();
  fromWindow(panel, { type: 'APP_READY', payload: { permissions: {} } });
  await vi.advanceTimersByTimeAsync(0);
  expect(button.textContent).toBe('Syncing…');
  fromWindow(panel, { type: 'APP_READY', payload: { btnConfig: {} } });
  await vi.advanceTimersByTimeAsync(0);
  expect(alert()).toBe('No result arrived in time. It may have run already. Check first, then decide whether to run it again');
});

it('keeps a sync running when the tooltip closes, and shows it when opened again', async () => {
  const listeners = countListeners();
  const first = openTooltip();
  first.button.click();
  first.tooltip.dispatchEvent(new MouseEvent('mouseleave'));
  expect(first.tooltip.isConnected).toBe(false);

  const second = openTooltip();
  expect(second.button.textContent).toBe('Syncing…');
  expect(second.button.disabled).toBe(true);
  second.button.click();
  manager.clearAllPlugins();
  const third = openTooltip();
  expect(requests()).toHaveLength(1);
  answer({ success: true });
  await vi.waitFor(() => expect(third.button.textContent).toBe('✓ Synced!'));
  expect(first.button.textContent).toBe('Syncing…');
  expect(listeners()).toBe(0);

  third.button.click();
  expect(requests()).toHaveLength(2);
  answer({ success: false, error: 'No' });
  await vi.waitFor(() => expect(third.alert()).toBe('No'));
  expect(openTooltip().button.textContent).toBe('🔄 Sync');
});

async function showBadge() {
  document.body.insertAdjacentHTML('beforeend', '<div id="main"><header></header></div>');
  vi.spyOn(manager, 'getEnabledPluginsFromIframe').mockResolvedValue({
    enabledPlugins: [{ id: 'crm', name: 'CRM', position: 'below-name', content: { content: 'Text', link: 'https://crm.example', sync: true } }],
  });
  await manager.displayPluginsInChat();
  const badge = document.querySelector('.wa-plugin-badge')!;
  const enter = () => {
    badge.dispatchEvent(new MouseEvent('mouseenter'));
    const tooltip = document.getElementById('wa-plugin-tooltip-crm')!;
    [...tooltip.querySelectorAll('button')].find((item) => item.textContent?.includes('Sync'))!.click();
    return tooltip;
  };
  const leave = () => {
    badge.dispatchEvent(new MouseEvent('mouseleave'));
    document.body.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); // where jsdom's :hover is now
  };
  return { enter, leave };
}

it('keeps the tooltip and its sync when the mouse comes straight back to the badge', async () => {
  const { enter, leave } = await showBadge();
  vi.useFakeTimers();
  const listeners = countListeners();
  enter();
  leave();
  vi.advanceTimersByTime(20);
  const tooltip = enter();
  document.body.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  vi.advanceTimersByTime(100);
  expect(tooltip.isConnected).toBe(true);
  expect(listeners()).toBe(1);
  leave();
  vi.advanceTimersByTime(50);
  expect(tooltip.isConnected).toBe(false);
});

it('notices a restart also when the panel was still starting at the click', async () => {
  MainUI.getInstance().setAppReady(false);
  const { button, alert } = openTooltip();
  button.click();
  const ready = { type: 'APP_READY', payload: { btnConfig: {} } };
  fromWindow(panel, ready);
  await Promise.resolve();
  expect(button.textContent).toBe('Syncing…');
  fromWindow(panel, ready);
  await vi.waitFor(() => expect(alert()).toBe('No result arrived in time. It may have run already. Check first, then decide whether to run it again'));
});

it('keeps two plugins apart, and the chat the tooltip was opened for', async () => {
  const first = openTooltip('one');
  const second = openTooltip('two');
  manager.initialize('222@c.us');
  first.button.click();
  second.button.click();
  const [one, two] = requests();
  expect(one.payload).toEqual({ pluginId: 'one', chatId: '111@c.us' });
  answer({ success: false, error: 'No' }, two.requestId);
  await vi.waitFor(() => expect(second.alert()).toBe('No'));
  expect(first.button.textContent).toBe('Syncing…');
  answer({ success: true }, one.requestId);
  await vi.waitFor(() => expect(first.button.textContent).toBe('✓ Synced!'));
});

it('shows the Sync button without a link, and an object as a list', () => {
  const badge = document.body.appendChild(document.createElement('span'));
  const show = (content: any) => {
    manager.showPluginTooltip(badge, content, 'crm');
    return document.getElementById('wa-plugin-tooltip-crm')!;
  };
  const card = show({ content: { status: 'open', open: 0 }, link: '', sync: true });
  expect(card.textContent).toContain('Sync');
  expect(card.querySelector('a')).toBeNull();
  expect([...card.querySelectorAll('li')].map((item) => item.textContent)).toEqual([expect.stringContaining('status: open'), expect.stringContaining('open: 0')]);
  expect(show({ content: '{"a":<b>1</b>}', sync: false }).textContent).toContain('{"a":<b>1</b>}');
  expect(show({ content: 0, sync: false }).textContent).toContain('0');
});
