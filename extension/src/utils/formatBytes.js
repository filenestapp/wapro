/** 1536 is "1.5 KB". `round` works on the tenths. */
export const formatBytes = (bytes, round = Math.round) => {
  if (!bytes) return '0 KB';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${round((bytes / 1024 ** i) * 10) / 10} ${units[i]}`;
};
