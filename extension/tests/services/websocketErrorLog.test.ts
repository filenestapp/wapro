import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  debugLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() },
}));
vi.mock('../../src/utils/debug', () => ({ debugLogger: mocks.debugLogger, default: mocks.debugLogger }));
vi.mock('../../src/services/apiClient', () => ({ apiClient: {} }));

import { websocketService } from '../../src/services/websocketService';

it('does not log the connection error event, whose target holds the token', async () => {
  let socket: any;
  vi.stubGlobal('WebSocket', class {
    readyState = 3;
    onerror: any;
    constructor(public url: string) { socket = this; }
    close() {}
  });
  const connected = websocketService.connect('synthetic-token');
  expect(socket.url).toContain('synthetic-token');
  socket.onerror({ type: 'error', target: { url: socket.url } });
  await expect(connected).rejects.toThrow('WebSocket connection failed');
  websocketService.disconnect();

  expect(mocks.debugLogger.error).toHaveBeenCalled();
  expect(JSON.stringify(Object.values(mocks.debugLogger).map((log) => log.mock.calls))).not.toContain('synthetic-token');
});
