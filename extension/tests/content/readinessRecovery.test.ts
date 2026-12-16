import { describe, expect, it, vi } from 'vitest';
import { recoverFromReadinessFailure } from '../../content/utils/readinessRecovery';

function createRuntime(lastReloadAt?: number) {
  const values = new Map<string, string>();
  if (lastReloadAt !== undefined) {
    values.set('wa-pro-readiness-reload-at', String(lastReloadAt));
  }

  return {
    values,
    runtime: {
      notify: vi.fn(),
      alert: vi.fn(),
      location: {
        reload: vi.fn(),
      },
      sessionStorage: {
        getItem: vi.fn((key: string) => values.get(key) ?? null),
        setItem: vi.fn((key: string, value: string) => {
          values.set(key, value);
        }),
      },
    },
  };
}

describe('recoverFromReadinessFailure', () => {
  it('shows a non-blocking notification (never window.alert) and reloads on first failure', () => {
    const { runtime, values } = createRuntime();

    expect(recoverFromReadinessFailure(runtime, 100_000)).toBe(true);
    expect(runtime.notify).toHaveBeenCalledOnce();
    expect(runtime.alert).not.toHaveBeenCalled();
    expect(runtime.location.reload).toHaveBeenCalledOnce();
    expect(values.get('wa-pro-readiness-reload-at')).toBe('100000');
  });

  it('prevents an automatic reload loop during the cooldown without blocking alerts', () => {
    const { runtime } = createRuntime(100_000);

    expect(recoverFromReadinessFailure(runtime, 120_000)).toBe(false);
    expect(runtime.notify).toHaveBeenCalledOnce();
    expect(runtime.alert).not.toHaveBeenCalled();
    expect(runtime.location.reload).not.toHaveBeenCalled();
  });

  it('allows another automatic reload after the cooldown', () => {
    const { runtime } = createRuntime(100_000);

    expect(recoverFromReadinessFailure(runtime, 500_000)).toBe(true);
    expect(runtime.location.reload).toHaveBeenCalledOnce();
  });
});
