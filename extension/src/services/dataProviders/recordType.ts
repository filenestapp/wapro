/** A bulk change is queued under the plural name of its type. */
const SINGULAR: Record<string, string> = {
  contacts: 'contact',
  messages: 'message',
  campaigns: 'campaign',
  settings: 'setting',
  timeBasedReplies: 'timeBasedReply',
  actions: 'action',
  customTags: 'customTag',
  mediaTags: 'mediaTag',
  aiAnalysisReports: 'aiAnalysisReport',
  aiPrompts: 'aiPrompt',
  callLogs: 'callLog',
  plugins: 'plugin',
};
export const recordType = (entityType: string): string => SINGULAR[entityType] ?? entityType;
/** The key of its sync module. */
export const moduleOf = (entityType: string): string =>
  Object.keys(SINGULAR).find(plural => SINGULAR[plural] === entityType) ?? (entityType === 'todo' ? 'todos' : entityType);
