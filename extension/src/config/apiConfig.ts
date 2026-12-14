// Fallbacks only; real values are injected at build time from VITE_WA_PLUS_API_URL / S3_URL
// (see scripts/endpoint-config.mjs).
export const DEFAULT_API_BASE_URL = 'https://api.wapro.ai/api';
export const DEFAULT_S3_BASE_URL = 'https://media.wapro.ai';

const readString = (value: unknown): string | undefined => {
  return typeof value === 'string' && value.trim() ? value : undefined;
};

export const getApiBaseUrl = (): string => {
  return readString((globalThis as any).__WA_PLUS_API_URL) || DEFAULT_API_BASE_URL;
};

export const getS3BaseUrl = (): string => {
  return readString((globalThis as any).__WA_PLUS_S3_URL) || DEFAULT_S3_BASE_URL;
};

export const API_BASE_URL = getApiBaseUrl();
export const S3_BASE_URL = getS3BaseUrl();
