// The shared lists of a workspace as clients store them, and the few fields of each entry that the
// form shows. Everything else in an entry is kept as it is.
export type ConfigItem = Record<string, unknown>;
export const itemKinds = ['messageTemplates', 'knowledgeBase', 'tasks', 'flows', 'plugins'] as const;
export type ItemKind = typeof itemKinds[number];
export type FlowType = 'message' | 'action' | 'chart';

export interface ItemFields {
  name?: string;
  content?: string;
  tags?: string[];
  /** The answer is a flow, which the form keeps as it is. */
  answerFlow?: boolean;
  description?: string;
  /** An ISO date and time. */
  dueDate?: string | null;
  enabled?: boolean;
  completed?: boolean;
  flowType?: FlowType;
  /** The shared template a flow sends. Empty: its own text. */
  templateId?: string | null;
  /** Shown in chats, or only run by other features. */
  inChat?: boolean;
  actionId?: string;
  syncActionId?: string | null;
  scope?: string;
  position?: string;
}

const isItem = (value: unknown): value is ConfigItem => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');
const parse = (value: unknown): unknown => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
};

/** Null when the value is not a list of entries. */
export const toItems = (value: unknown): ConfigItem[] | null => {
  if (value === null || value === undefined || value === '') return [];
  const list = parse(value);
  return Array.isArray(list) && list.every(isItem) ? list : null;
};

/** Pictures, lists, events and random texts are stored as JSON. The form only edits plain text. */
export const isSpecialContent = (value: unknown): boolean => {
  const parsed = typeof value === 'string' ? parse(value) : undefined;
  return !!parsed && typeof parsed === 'object';
};

export const flowSettings = (item: ConfigItem): ConfigItem => {
  const settings = parse(item.action);
  return isItem(settings) ? settings : {};
};

/** Decided the way clients run a flow: chart, then message, else an action. */
export const flowTypeOf = (item: ConfigItem): FlowType => {
  const settings = flowSettings(item);
  if (settings.workflowGraph) return 'chart';
  return settings.customMessage || settings.messageTemplateId ? 'message' : 'action';
};

export const isScheduled = (item: ConfigItem): boolean => {
  const { schedule } = flowSettings(item);
  return isItem(schedule) && schedule.enabled === true;
};

const audienceOf = (item: ConfigItem): ConfigItem => {
  const { contactFilters } = flowSettings(item);
  return isItem(contactFilters) ? contactFilters : {};
};

// Clients store the number of days with every flow. It is a condition only together with birthdayFilter or cedFilter.
const notConditions = ['selectedTags', 'birthdayDays', 'cedDays'];

/** Whether a message flow has conditions that the form does not show. */
export const hasOtherAudience = (item: ConfigItem): boolean =>
  Object.entries(audienceOf(item)).some(([key, value]) =>
    !notConditions.includes(key) && value !== '' && value !== null && value !== undefined && !(Array.isArray(value) && value.length === 0));

const toTags = (value: unknown): string[] => {
  const list = Array.isArray(value) ? value : parse(value);
  const tags = Array.isArray(list) ? list : typeof value === 'string' ? value.split(',') : [];
  return tags.map(tag => String(tag).trim()).filter(Boolean);
};

/** The ID that clients use for an entry: each kind has its own other names for it. */
const idKeys: Record<ItemKind, string[]> = {
  messageTemplates: ['id', 'messageId'],
  knowledgeBase: ['id', 'entryId'],
  tasks: ['id', 'todoId'],
  flows: ['id', 'actionId', 'name'],
  plugins: ['id', 'pluginId', 'name'],
};

export const itemId = (kind: ItemKind, item: ConfigItem): string => text(idKeys[kind].map(key => item[key]).find(value => text(value)));

/** Clients keep only one of several entries with the same ID. */
export const repeatedIds = (kind: ItemKind, items: ConfigItem[]): string[] => {
  const ids = items.map(item => itemId(kind, item)).filter(Boolean);
  return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
};

/** The title as clients compare it. */
export const titleKey = (item: ConfigItem): string =>
  (text(item.title) || 'Untitled knowledge').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

/** Clients use only the first of several knowledge entries with the same title. */
export const repeatedTitles = (items: ConfigItem[]): string[] => {
  const keys = items.map(titleKey);
  return [...new Set(items.filter((_, index) => keys.indexOf(keys[index]) !== index).map(item => text(item.title).trim()))];
};

/** Clients run the flow of an answer without a type too. */
export const answersWithFlow = (item: ConfigItem): boolean => (item.answerType ? item.answerType === 'workflow' : Boolean(item.workflowId));

/** `crypto.randomUUID` does not exist on a page without HTTPS. */
export const newId = (): string =>
  `shared-${Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')}`;

/** Gives each entry its ID. Clients add an entry without an ID again each time. */
export const withIds = (kind: ItemKind, items: ConfigItem[], newId: () => string): ConfigItem[] =>
  items.map(item => ({ ...item, id: itemId(kind, item) || newId() }));

export const toFields = (kind: ItemKind, item: ConfigItem): ItemFields => {
  switch (kind) {
    case 'messageTemplates':
      return { name: text(item.template) || text(item.subject), content: text(item.content), enabled: item.isActive !== false };
    case 'knowledgeBase':
      return { name: text(item.title), content: text(item.answer) || text(item.content), tags: toTags(item.tags), answerFlow: answersWithFlow(item) };
    case 'tasks':
      return { name: text(item.title), dueDate: text(item.dueDate) || null, completed: item.completed === true };
    case 'flows': {
      const settings = flowSettings(item);
      return {
        name: text(item.name) || text(item.actionId) || text(item.id),
        description: text(item.description),
        inChat: item.label !== 'backend',
        flowType: flowTypeOf(item),
        // Clients send the own text when a flow has both.
        templateId: settings.customMessage ? null : text(settings.messageTemplateId) || null,
        content: text(settings.customMessage),
        tags: toTags(audienceOf(item).selectedTags),
        actionId: text(settings.actionId) || undefined,
      };
    }
    case 'plugins':
      return {
        name: text(item.name) || text(item.pluginId) || text(item.id),
        actionId: text(item.actionId) || undefined,
        syncActionId: text(item.syncActionId) || null,
        scope: text(item.scope) || 'individual',
        position: text(item.position) || 'below-name',
        enabled: item.enabled !== false,
      };
  }
};

const without = (item: ConfigItem, ...keys: string[]): ConfigItem =>
  Object.fromEntries(Object.entries(item).filter(([key]) => !keys.includes(key)));

const flowAction = (item: ConfigItem, fields: ItemFields): ConfigItem => {
  const settings = flowSettings(item);
  if (fields.flowType === 'chart') return settings;
  // Clients run the chart when a flow has one, whatever else is set.
  if (fields.flowType === 'action') {
    return {
      contextCount: 0,
      ...without(settings, 'workflowGraph', 'customMessage', 'messageTemplateId', 'contactFilters'),
      actionId: fields.actionId,
    };
  }
  return {
    ...without(settings, 'workflowGraph', 'actionId', 'contextCount', 'nextWorkflowId', 'customMessage', 'messageTemplateId'),
    ...(fields.templateId ? { messageTemplateId: fields.templateId } : { customMessage: fields.content?.trim() }),
    contactFilters: { ...audienceOf(item), selectedTags: fields.tags || [] },
  };
};

/** The entry with the values of the form. Clients need an ID to update an entry instead of adding it again. */
export const applyFields = (kind: ItemKind, item: ConfigItem, fields: ItemFields, newId: string): ConfigItem => {
  const name = fields.name?.trim();
  const base = { ...item, id: itemId(kind, item) || newId };
  switch (kind) {
    case 'messageTemplates':
      return { ...base, template: name, subject: item.subject && item.subject !== item.template ? item.subject : name, content: fields.content, isActive: fields.enabled };
    case 'knowledgeBase': {
      const entry = { ...base, title: name, tags: fields.tags || [] };
      if (fields.answerFlow) return entry;
      // Clients find an entry by its title and keep the former flow when it is missing. A new entry can have the title of a
      // deleted one, and others can have changed this one to a flow while the form was open.
      const isNew = !itemId(kind, item);
      return { ...entry, ...(isNew || answersWithFlow(item) ? { answerType: 'text', workflowId: '' } : {}), answer: fields.content };
    }
    case 'tasks':
      // Clients keep the former date when it is missing.
      return { ...base, title: name, completed: fields.completed === true, dueDate: fields.dueDate || null };
    case 'flows':
      return {
        ...base,
        name,
        description: fields.description?.trim() || '',
        label: fields.inChat ? 'frontend' : 'backend',
        action: flowAction(item, fields),
      };
    case 'plugins':
      return {
        ...base,
        name,
        actionId: fields.actionId,
        // Clients keep the former one when it is missing.
        syncActionId: fields.syncActionId || '',
        scope: fields.scope,
        position: fields.position,
        enabled: fields.enabled,
      };
  }
};

const namedActions = (value: unknown): string[] => {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, entry]) =>
    (key === 'actionId' || key === 'syncActionId' ? [text(entry)].filter(Boolean) : namedActions(entry)));
};

/** The team actions an entry needs, at any depth, such as in the steps of a chart. Without one of them the server refuses to save. */
export const usedActions = (kind: ItemKind, item: ConfigItem): string[] => {
  // The own actionId of a flow is another name for its ID.
  if (kind === 'flows') return namedActions(flowSettings(item));
  return kind === 'plugins' ? namedActions(item) : [];
};

/** Email, WhatsApp ID or phone number, written the way the server compares it. Null when it is none of them. */
export const toUserEntry = (value: string): string | null => {
  // Clients have no plus sign in a WhatsApp ID.
  const entry = value.trim().replace(/^\+(?=\d+@(c\.us|lid)$)/i, '');
  if (/^[^\s@]+@[^\s@]+$/.test(entry)) return entry;
  const digits = entry.replace(/[\s()+-]/g, '');
  return /^\d{6,20}$/.test(digits) ? digits : null;
};

const isIPv4 = (value: string) => /^(\d{1,3})(\.\d{1,3}){3}$/.test(value) && value.split('.').every(part => String(Number(part)) === part && Number(part) < 256);

const isIPv6 = (value: string) => {
  if (!value.includes(':') || /[^\da-f:.]/i.test(value)) return false;
  try {
    return Boolean(new URL(`http://[${value}]/`));
  } catch {
    return false;
  }
};

/** One address, or a range such as 10.0.0.0/24. */
export const isAddressEntry = (value: string): boolean => {
  const [address, size, ...rest] = value.trim().split('/');
  const bits = isIPv4(address) ? 32 : isIPv6(address) ? 128 : 0;
  if (!bits || rest.length) return false;
  return size === undefined || (/^\d{1,3}$/.test(size) && Number(size) <= bits);
};
