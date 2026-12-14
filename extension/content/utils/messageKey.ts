const OBJECT_STRING = '[object Object]';

/**
 * Resolve the canonical serialized value of a WhatsApp message key.
 *
 * Recent WhatsApp Web builds cache this value in a minified property and only
 * expose `_serialized` after WA-JS patches the key. Calling `toString()` keeps
 * message parsing reliable when that compatibility patch has not run yet.
 */
export function serializeMessageKey(key: unknown): string | undefined {
  if (typeof key === 'string') {
    return key || undefined;
  }
  if (!key || (typeof key !== 'object' && typeof key !== 'function')) {
    return undefined;
  }

  try {
    const serialized = (key as { _serialized?: unknown })._serialized;
    if (typeof serialized === 'string' && serialized.length > 0) {
      return serialized;
    }
  } catch {
    // Fall through to the canonical MsgKey string representation.
  }

  try {
    const toString = (key as { toString?: unknown }).toString;
    if (typeof toString !== 'function') {
      return undefined;
    }

    const serialized = toString.call(key);
    if (
      typeof serialized === 'string' &&
      serialized.length > 0 &&
      serialized !== OBJECT_STRING
    ) {
      return serialized;
    }
  } catch {
    // An invalid or partially initialized message key cannot be serialized.
  }

  return undefined;
}
