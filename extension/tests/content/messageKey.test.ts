import { describe, expect, it } from 'vitest';
import { serializeMessageKey } from '../../content/utils/messageKey';

describe('serializeMessageKey', () => {
  it('returns an existing serialized message key', () => {
    expect(
      serializeMessageKey({
        _serialized: 'true_120363111@g.us_ABC123',
      }),
    ).toBe('true_120363111@g.us_ABC123');
  });

  it('falls back to the canonical string when the production key is minified', () => {
    const key = {
      $1: 'true_78590016262217@lid_3EB0BD3BC455D516DB0AA8_out',
      toString() {
        return this.$1;
      },
    };

    expect(serializeMessageKey(key)).toBe(
      'true_78590016262217@lid_3EB0BD3BC455D516DB0AA8_out',
    );
  });

  it('falls back to toString when the serialized getter is unavailable', () => {
    const key = {
      get _serialized(): string {
        throw new Error('WA-JS patch is not ready');
      },
      toString() {
        return 'false_120363111@g.us_DEF456';
      },
    };

    expect(serializeMessageKey(key)).toBe('false_120363111@g.us_DEF456');
  });

  it('rejects the default object string representation', () => {
    expect(serializeMessageKey({})).toBeUndefined();
  });
});
