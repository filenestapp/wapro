const browsers: [RegExp, string][] = [
  [/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox\//, 'Firefox'], [/Chrome\//, 'Chrome'], [/Safari\//, 'Safari'],
];
const systems: [RegExp, string][] = [
  [/iPhone|iPad/, 'iOS'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X|Macintosh/, 'macOS'], [/Linux/, 'Linux'],
];

/** Short name of a browser and its system, such as "Chrome · macOS". Empty when neither is known. */
export const deviceName = (userAgent?: string) => [browsers, systems]
  .map(list => list.find(([pattern]) => pattern.test(userAgent || ''))?.[1])
  .filter(Boolean)
  .join(' · ');
