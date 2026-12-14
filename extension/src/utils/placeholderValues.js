const normalizePlaceholderKey = (key) => String(key || '').trim().toLowerCase();

export const getCustomPlaceholders = (contact) => {
  const rawPlaceholders = contact?.customData?.placeholders || contact?.placeholders || {};
  return Object.entries(rawPlaceholders).reduce((result, [key, value]) => {
    const normalizedKey = normalizePlaceholderKey(key);
    if (normalizedKey) {
      result[normalizedKey] = value == null ? '' : String(value);
    }
    return result;
  }, {});
};

export const replaceCustomPlaceholders = (message, contact) => {
  if (!message || typeof message !== 'string' || !contact) return message;

  const placeholders = getCustomPlaceholders(contact);
  if (Object.keys(placeholders).length === 0) return message;

  return message.replace(/\{([a-zA-Z0-9_.-]+)\}/g, (match, key) => {
    const normalizedKey = normalizePlaceholderKey(key);
    return Object.prototype.hasOwnProperty.call(placeholders, normalizedKey)
      ? placeholders[normalizedKey]
      : match;
  });
};
