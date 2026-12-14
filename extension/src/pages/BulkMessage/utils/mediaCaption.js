export const flattenCaptionValue = (value) => {
  if (Array.isArray(value)) {
    return value.flat(Infinity).filter(item => item !== null && item !== undefined).map(String);
  }
  if (value === null || value === undefined) {
    return [];
  }
  return [String(value)];
};

export const getMediaCaptionText = (caption) => {
  if (!caption) {
    return '';
  }

  if (typeof caption === 'string') {
    return caption;
  }

  if (typeof caption !== 'object') {
    return String(caption);
  }

  if (caption.type === 'single') {
    return flattenCaptionValue(caption.value).find(item => item.trim()) || '';
  }

  if (caption.type === 'random') {
    return flattenCaptionValue(caption.value).filter(item => item.trim()).join('\n');
  }

  return flattenCaptionValue(caption.value).filter(item => item.trim()).join('\n');
};

export const hasMediaCaptionText = (caption) => getMediaCaptionText(caption).trim().length > 0;
