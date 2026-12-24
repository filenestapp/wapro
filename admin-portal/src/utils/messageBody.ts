export type MessageBodyKind = 'empty' | 'image' | 'video' | 'audio' | 'document' | 'url' | 'text';

const IMAGE_URL_RE = /\.(avif|gif|jpe?g|png|webp)(\?.*)?$/i;
const VIDEO_URL_RE = /\.(m4v|mov|mp4|mpeg|mpg|ogg|ogv|webm)(\?.*)?$/i;
const AUDIO_URL_RE = /\.(aac|amr|flac|m4a|mp3|oga|ogg|opus|wav|webm)(\?.*)?$/i;
const DOCUMENT_URL_RE = /\.(csv|doc|docx|key|numbers|pages|pdf|ppt|pptx|rtf|txt|xls|xlsx|zip|rar|7z)(\?.*)?$/i;
const URL_RE = /^https?:\/\/\S+$/i;
const URL_WITHOUT_SCHEME_RE = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?::\d+)?(?:\/\S*)?$/i;

const contentTypeKindCache = new Map<string, Promise<MessageBodyKind>>();

export const normalizeMessageBody = (body?: string | null): string => {
  return typeof body === 'string' ? body.trim() : '';
};

export const isMessageBodyUrl = (body?: string | null): boolean => {
  return Boolean(getRenderableBodyUrl(body));
};

export const getRenderableBodyUrl = (body?: string | null): string => {
  const value = normalizeMessageBody(body);
  if (!value) return '';
  if (URL_RE.test(value)) return value;
  if (URL_WITHOUT_SCHEME_RE.test(value)) return `https://${value}`;
  return '';
};

export const getImageSourceFromBody = (body?: string | null): string => {
  const value = normalizeMessageBody(body);
  if (!value) return '';
  if (value.startsWith('data:image/')) return value;
  if (value.startsWith('/9j/')) return `data:image/jpeg;base64,${value}`;
  if (value.startsWith('iVBORw0KGgo')) return `data:image/png;base64,${value}`;
  const url = getRenderableBodyUrl(value);
  if (url && IMAGE_URL_RE.test(url)) return url;
  return '';
};

export const getUrlMediaKind = (body?: string | null): Exclude<MessageBodyKind, 'empty' | 'text'> | '' => {
  const value = normalizeMessageBody(body);
  if (!value) return '';
  const url = getRenderableBodyUrl(value);
  if (getImageSourceFromBody(value)) return 'image';
  if (value.startsWith('data:video/') || (url && VIDEO_URL_RE.test(url))) return 'video';
  if (value.startsWith('data:audio/') || (url && AUDIO_URL_RE.test(url))) return 'audio';
  if (url && DOCUMENT_URL_RE.test(url)) return 'document';
  if (url) return 'url';
  return '';
};

export const getMessageBodyKind = (body?: string | null): MessageBodyKind => {
  const value = normalizeMessageBody(body);
  if (!value) return 'empty';
  return getUrlMediaKind(value) || 'text';
};

export const getUrlDisplayLabel = (body?: string | null): string => {
  const value = normalizeMessageBody(body);
  if (!value) return 'Media URL';
  const urlValue = getRenderableBodyUrl(value) || value;

  try {
    const url = new URL(urlValue);
    const path = url.pathname === '/' ? '' : url.pathname;
    return `${url.hostname}${path}`;
  } catch {
    return value;
  }
};

export const getTextPreview = (body?: string | null, maxLength = 80): string => {
  const value = normalizeMessageBody(body);
  if (!value) return '';
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 3))}...`;
};

export const getUrlFileName = (body?: string | null): string => {
  const value = normalizeMessageBody(body);
  if (!value) return 'Document';
  const urlValue = getRenderableBodyUrl(value) || value;

  try {
    const url = new URL(urlValue);
    const fileName = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '');
    return fileName || url.hostname;
  } catch {
    return getUrlDisplayLabel(value);
  }
};

export const getMessageBodyKindFromContentType = (contentType?: string | null): MessageBodyKind => {
  const value = (contentType || '').toLowerCase().split(';')[0].trim();
  if (!value) return 'url';
  if (value.startsWith('image/')) return 'image';
  if (value.startsWith('video/')) return 'video';
  if (value.startsWith('audio/')) return 'audio';
  if (
    value === 'application/pdf' ||
    value === 'application/zip' ||
    value === 'application/x-zip-compressed' ||
    value.includes('document') ||
    value.includes('presentation') ||
    value.includes('spreadsheet') ||
    value.includes('msword') ||
    value.includes('ms-excel') ||
    value.includes('ms-powerpoint') ||
    value.startsWith('text/')
  ) {
    return 'document';
  }
  return 'url';
};

export const resolveMessageBodyKind = async (body?: string | null, signal?: AbortSignal): Promise<MessageBodyKind> => {
  const initialKind = getMessageBodyKind(body);
  if (initialKind !== 'url') return initialKind;
  if (signal?.aborted) return initialKind;

  const url = getRenderableBodyUrl(body);
  if (!url) return initialKind;

  let cached = contentTypeKindCache.get(url);
  if (!cached) {
    cached = fetch(url, { method: 'HEAD' })
      .then((response) => getMessageBodyKindFromContentType(response.headers.get('content-type')))
      .catch(() => 'url' as MessageBodyKind);
    contentTypeKindCache.set(url, cached);
  }

  return cached;
};

export type MessageKind =
  | 'text' | 'image' | 'video' | 'audio' | 'document' | 'url' | 'contact' | 'location' | 'deleted' | 'encrypted';

const TYPE_KINDS: Record<string, MessageKind> = {
  image: 'image',
  picture: 'image',
  sticker: 'image',
  video: 'video',
  audio: 'audio',
  ptt: 'audio',
  document: 'document',
  pdf: 'document',
  vcard: 'contact',
  contacts: 'contact',
  location: 'location',
  revoked: 'deleted',
  ciphertext: 'encrypted',
};

/** What a WhatsApp message type is shown as. Undefined for text and types without an own name. */
export const messageTypeKind = (type?: string): MessageKind | undefined => TYPE_KINDS[(type || '').toLowerCase()];
