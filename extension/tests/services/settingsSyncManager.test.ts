import { describe, expect, it } from 'vitest';
import { planSettingsSync } from '../../src/services/sync/settingsSyncManager';

const setting = (key: string, value: unknown, updatedAt: string) => ({
  key,
  value,
  updatedAt: new Date(updatedAt),
});

describe('settingsSyncManager', () => {
  it('downloads remote settings that are not present locally', () => {
    const plan = planSettingsSync(
      [setting('aiAssistantBotInfo', { role: 'Support' }, '2026-08-01T00:00:00Z')],
      [],
    );

    expect(plan.toDownload).toHaveLength(1);
    expect(plan.toUpload).toHaveLength(0);
  });

  it('uploads local settings that are not present remotely', () => {
    const plan = planSettingsSync(
      [],
      [setting('theme', 'dark', '2026-08-01T00:00:00Z')],
    );

    expect(plan.toUpload).toHaveLength(1);
    expect(plan.toDownload).toHaveLength(0);
  });

  it('uses the newest non-default value when both sides changed', () => {
    const plan = planSettingsSync(
      [setting('theme', 'dark', '2026-08-01T00:00:00Z')],
      [setting('theme', 'light', '2026-08-02T00:00:00Z')],
    );

    expect(plan.toUpload.map(item => item.key)).toEqual(['theme']);
    expect(plan.toDownload).toHaveLength(0);
    expect(plan.conflicts).toBe(1);
  });

  it('does not take another order of the same keys for a change', () => {
    const local = setting('a', { on: true, labelId: '1', more: [{ x: 1, y: 2 }] }, '2026-08-02T00:00:00Z');
    const plan = (value: unknown) => planSettingsSync([setting('a', value, '2026-08-01T00:00:00Z')], [local]);
    expect(plan({ more: [{ y: 2, x: 1 }], labelId: '1', on: true })).toMatchObject({ toUpload: [], toDownload: [], conflicts: 0 });
    expect(plan({ more: [{ y: 1, x: 2 }], labelId: '1', on: true }).toUpload).toHaveLength(1);
  });

  it('does not let a bootstrap default overwrite a remote preference', () => {
    const plan = planSettingsSync(
      [setting('theme', 'dark', '2026-08-01T00:00:00Z')],
      [setting('theme', 'system', '2026-08-02T00:00:00Z')],
    );

    expect(plan.toDownload.map(item => item.key)).toEqual(['theme']);
    expect(plan.toUpload).toHaveLength(0);
  });

  it('keeps local sync bookkeeping local', () => {
    const plan = planSettingsSync(
      [setting('cloudSyncEnabled', true, '2026-08-02T00:00:00Z')],
      [setting('cloudSyncEnabled', false, '2026-08-01T00:00:00Z')],
    );

    expect(plan.toUpload).toHaveLength(0);
    expect(plan.toDownload).toHaveLength(0);
    expect(plan.conflicts).toBe(0);
  });
});
