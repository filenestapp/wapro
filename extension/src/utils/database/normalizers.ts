import type { DbKnowledgeEntry, DbMessage, DbTodo } from '../../types/whatsapp';

export type KnowledgeEntryInput = {
  id?: string;
  title: string;
  answer: string;
  tags?: unknown;
  answerType?: 'text' | 'workflow';
  workflowId?: string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  version?: number;
};

export type KnowledgeEntryUpdateInput = {
  title?: string;
  answer?: string;
  answerType?: 'text' | 'workflow';
  workflowId?: string;
  tags?: unknown;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  version?: number;
};

export type MessageUpsertInput = {
  id?: string;
  template?: string;
  subject?: string | null;
  content?: string;
  isActive?: boolean;
  workflowId?: string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  version?: number;
};

export type TodoUpsertInput = {
  id?: string;
  title?: string;
  completed?: boolean;
  contactIds?: string[];
  dueDate?: Date | string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  version?: number;
  // Auto-execution fields
  autoExecute?: boolean;
  executionConfig?: {
    type: 'message' | 'workflow';
    templateId?: string;
    customMessage?: string;
    workflowId?: string;
  };
  executed?: boolean;
  executedAt?: Date | string | null;
  executionError?: string;
  // Message link field
  messageId?: string;
};

export const normalizeDateValue = (value?: Date | string): Date => {
  if (value instanceof Date) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return new Date();
};

export const normalizeKnowledgeTags = (tags?: unknown): string[] => {
  if (tags == null) {
    return [];
  }
  if (Array.isArray(tags)) {
    return tags
      .map(tag => String(tag).trim())
      .filter(tag => tag.length > 0);
  }
  const single = String(tags).trim();
  return single ? [single] : [];
};

export const generateKnowledgeEntryId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export const normalizeKnowledgeEntryForInsert = (input: KnowledgeEntryInput): DbKnowledgeEntry => {
  const createdAt = normalizeDateValue(input.createdAt);

  return {
    id: input.id ?? generateKnowledgeEntryId(),
    title: input.title.trim(),
    answer: input.answer,
    tags: normalizeKnowledgeTags(input.tags),
    createdAt,
    updatedAt: normalizeDateValue(input.updatedAt ?? createdAt),
    version: typeof input.version === 'number' ? input.version : 1,
    answerType: input.answerType,
    workflowId: input.workflowId,
  };
};

export const normalizeKnowledgeEntryForUpdate = (
  existing: DbKnowledgeEntry,
  updates: KnowledgeEntryUpdateInput
): DbKnowledgeEntry => {
  const updatedCreatedAt = updates.createdAt
    ? normalizeDateValue(updates.createdAt)
    : existing.createdAt instanceof Date
      ? existing.createdAt
      : normalizeDateValue(existing.createdAt);

  return {
    ...existing,
    title: updates.title !== undefined ? updates.title : existing.title,
    answer: updates.answer !== undefined ? updates.answer : existing.answer,
    tags: updates.tags !== undefined ? normalizeKnowledgeTags(updates.tags) : normalizeKnowledgeTags(existing.tags),
    createdAt: updatedCreatedAt,
    updatedAt: normalizeDateValue(updates.updatedAt ?? new Date()),
    version: updates.version !== undefined ? updates.version : existing.version ?? 0,
    answerType: updates.answerType !== undefined ? updates.answerType : existing.answerType,
    workflowId: updates.workflowId !== undefined ? updates.workflowId : existing.workflowId,
  };
};

export const toOptionalDate = (value?: Date | string | null): Date | undefined => {
  if (value == null) {
    return undefined;
  }
  if (value instanceof Date) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return undefined;
};

export const normalizeMessageForInsert = (input: MessageUpsertInput): DbMessage => {
  if (!input.template) {
    throw new Error('Message template is required');
  }
  if (!input.content) {
    throw new Error('Message content is required');
  }

  const createdAt = normalizeDateValue(input.createdAt);

  return {
    id: input.id,
    template: input.template,
    subject: input.subject ?? undefined,
    content: input.content,
    isActive: input.isActive !== false,
    workflowId: input.workflowId,
    createdAt,
    updatedAt: normalizeDateValue(input.updatedAt ?? createdAt),
    version: typeof input.version === 'number' ? input.version : 0,
  };
};

export const normalizeMessageForUpdate = (existing: DbMessage, updates: MessageUpsertInput): DbMessage => {
  const updatedCreatedAt = updates.createdAt
    ? normalizeDateValue(updates.createdAt)
    : existing.createdAt instanceof Date
      ? existing.createdAt
      : normalizeDateValue(existing.createdAt);

  return {
    ...existing,
    template: updates.template ?? existing.template,
    subject: updates.subject !== undefined ? updates.subject ?? undefined : existing.subject,
    content: updates.content ?? existing.content,
    isActive: updates.isActive !== undefined ? updates.isActive !== false : existing.isActive !== false,
    workflowId: updates.workflowId !== undefined ? updates.workflowId : existing.workflowId,
    createdAt: updatedCreatedAt,
    updatedAt: normalizeDateValue(updates.updatedAt ?? new Date()),
    version: updates.version !== undefined ? updates.version : existing.version ?? 0,
  };
};

export const normalizeTodoForInsert = (input: TodoUpsertInput): DbTodo => {
  if (!input.title) {
    throw new Error('Todo title is required');
  }

  const createdAt = normalizeDateValue(input.createdAt);
  return {
    id: input.id,
    title: input.title,
    completed: input.completed === true,
    contactIds: Array.isArray(input.contactIds) ? input.contactIds : [],
    dueDate: toOptionalDate(input.dueDate),
    createdAt,
    updatedAt: normalizeDateValue(input.updatedAt ?? createdAt),
    version: typeof input.version === 'number' ? input.version : 0,
    // Auto-execution fields
    autoExecute: input.autoExecute,
    executionConfig: input.executionConfig,
    executed: input.executed,
    executedAt: toOptionalDate(input.executedAt),
    executionError: input.executionError,
    // Message link field
    messageId: input.messageId,
  };
};

export const normalizeTodoForUpdate = (existing: DbTodo, updates: TodoUpsertInput): DbTodo => {
  const updatedCreatedAt = updates.createdAt
    ? normalizeDateValue(updates.createdAt)
    : existing.createdAt instanceof Date
      ? existing.createdAt
      : normalizeDateValue(existing.createdAt);

  return {
    ...existing,
    title: updates.title ?? existing.title,
    completed: updates.completed !== undefined ? updates.completed : existing.completed,
    contactIds: updates.contactIds !== undefined ? updates.contactIds : existing.contactIds ?? [],
    dueDate: updates.dueDate !== undefined ? toOptionalDate(updates.dueDate) : existing.dueDate,
    createdAt: updatedCreatedAt,
    updatedAt: normalizeDateValue(updates.updatedAt ?? new Date()),
    // version: updates.version !== undefined ? updates.version : existing.version ? existing.version+1 : 1,
    // Auto-execution fields - preserve existing if not in updates
    autoExecute: updates.autoExecute !== undefined ? updates.autoExecute : existing.autoExecute,
    executionConfig: updates.executionConfig !== undefined ? updates.executionConfig : existing.executionConfig,
    executed: updates.executed !== undefined ? updates.executed : existing.executed,
    executedAt: updates.executedAt !== undefined ? toOptionalDate(updates.executedAt) : existing.executedAt,
    executionError: updates.executionError !== undefined ? updates.executionError : existing.executionError,
    // Message link field
    messageId: updates.messageId !== undefined ? updates.messageId : existing.messageId,
  };
};
