// Pictures and the video of the real product in public/media, recorded with made-up customers.
// They exist in Chinese and English; the other languages show the English ones.
export type MediaLocale = 'en' | 'zh';

export const mediaLocale = (locale: string): MediaLocale => (locale === 'zh' ? 'zh' : 'en');

export const mediaUrl = (locale: string, file: string): string => `/media/${mediaLocale(locale)}/${file}`;

/** Width and height in pixels, so that the page does not move while they load. */
export const SHOTS = {
  'reply-quick': {en: [880, 808], zh: [880, 808]},
  'reply-translate': {en: [850, 464], zh: [850, 428]},
  'reply-draft': {en: [704, 490], zh: [704, 490]},
  contacts: {en: [706, 968], zh: [706, 964]},
  campaigns: {en: [950, 1144], zh: [950, 1104]},
  automation: {en: [950, 1092], zh: [950, 848]},
  reports: {en: [950, 1344], zh: [950, 1240]},
  today: {en: [778, 724], zh: [778, 684]},
} as const satisfies Record<string, Record<MediaLocale, readonly [number, number]>>;

export type ShotName = keyof typeof SHOTS;
