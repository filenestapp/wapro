import { describe, it, expect } from 'vitest'
import { planSettingsSync } from '../../src/services/sync/settingsSyncManager'

// Extracted pure logic from SyncManager for normalization functions
// These are the data transformation functions that power the sync pipeline

describe('Sync Data Normalization - normalizeMessageTemplates', () => {
  const normalizeMessageTemplates = (items: any[]): any[] => {
    return items
      .filter(item => item && (item.template || item.content))
      .map(item => ({
        id: item.id || item.messageId,
        template: item.template || item.subject || 'Untitled template',
        subject: item.subject || item.template,
        content: item.content || '',
        isActive: item.isActive !== false,
        workflowId: item.workflowId,
        version: item.version,
      }))
  }

  it('filters out items without template or content', () => {
    expect(normalizeMessageTemplates([{}, null, { foo: 'bar' }])).toHaveLength(0)
  })

  it('normalizes item with template', () => {
    const result = normalizeMessageTemplates([{ id: '1', template: 'Hello', content: 'Hi there' }])
    expect(result).toEqual([{
      id: '1',
      template: 'Hello',
      subject: 'Hello',
      content: 'Hi there',
      isActive: true,
      workflowId: undefined,
      version: undefined,
    }])
  })

  it('falls back to subject for template name', () => {
    const result = normalizeMessageTemplates([{ id: '2', content: 'Body', subject: 'Subject' }])
    expect(result[0].template).toBe('Subject')
    expect(result[0].subject).toBe('Subject')
  })

  it('preserves isActive false', () => {
    const result = normalizeMessageTemplates([{ template: 'T', content: 'C', isActive: false }])
    expect(result[0].isActive).toBe(false)
  })

  it('defaults isActive to true', () => {
    const result = normalizeMessageTemplates([{ template: 'T', content: 'C' }])
    expect(result[0].isActive).toBe(true)
  })

  it('uses messageId as fallback id', () => {
    const result = normalizeMessageTemplates([{ messageId: 'm1', template: 'T', content: 'C' }])
    expect(result[0].id).toBe('m1')
  })
})

describe('Sync Data Normalization - normalizeKnowledgeBase', () => {
  const normalizeKnowledgeBase = (items: any[]): any[] => {
    return items
      .filter(item => item && (item.title || item.answer))
      .map(item => ({
        id: item.id || item.entryId,
        title: item.title || 'Untitled knowledge',
        answer: item.answer || item.content || '',
        answerType: item.answerType || 'text',
        workflowId: item.workflowId,
        tags: Array.isArray(item.tags) ? item.tags : [],
        version: item.version,
      }))
  }

  it('filters out items without title or answer', () => {
    expect(normalizeKnowledgeBase([{}, null, { foo: 'bar' }])).toHaveLength(0)
  })

  it('normalizes knowledge entry', () => {
    const result = normalizeKnowledgeBase([{ id: 'k1', title: 'FAQ', answer: 'Answer' }])
    expect(result[0]).toEqual({
      id: 'k1',
      title: 'FAQ',
      answer: 'Answer',
      answerType: 'text',
      workflowId: undefined,
      tags: [],
      version: undefined,
    })
  })

  it('uses entryId as fallback id', () => {
    const result = normalizeKnowledgeBase([{ entryId: 'e1', title: 'T' }])
    expect(result[0].id).toBe('e1')
  })

  it('converts non-array tags to empty array', () => {
    const result = normalizeKnowledgeBase([{ title: 'T', answer: 'A', tags: 'not-array' }])
    expect(result[0].tags).toEqual([])
  })

  it('preserves array tags', () => {
    const result = normalizeKnowledgeBase([{ title: 'T', answer: 'A', tags: ['tag1', 'tag2'] }])
    expect(result[0].tags).toEqual(['tag1', 'tag2'])
  })

  it('falls back answer to content', () => {
    const result = normalizeKnowledgeBase([{ title: 'T', content: 'C' }])
    expect(result[0].answer).toBe('C')
  })
})

describe('Sync Data Normalization - normalizeTasks', () => {
  const normalizeTasks = (items: any[]): any[] => {
    return items
      .filter(item => item && item.title)
      .map(item => ({
        id: item.id || item.todoId,
        title: item.title,
        completed: item.completed === true,
        contactIds: Array.isArray(item.contactIds) ? item.contactIds : [],
        dueDate: item.dueDate,
        autoExecute: item.autoExecute === true,
        executionConfig: item.executionConfig,
        executed: item.executed,
        executedAt: item.executedAt,
        executionError: item.executionError,
        messageId: item.messageId,
        version: item.version,
      }))
  }

  it('filters out items without title', () => {
    expect(normalizeTasks([{}, null, { id: '1' }])).toHaveLength(0)
  })

  it('normalizes task with defaults', () => {
    const result = normalizeTasks([{ id: 't1', title: 'Call Alice' }])
    expect(result[0]).toEqual({
      id: 't1',
      title: 'Call Alice',
      completed: false,
      contactIds: [],
      dueDate: undefined,
      autoExecute: false,
      executionConfig: undefined,
      executed: undefined,
      executedAt: undefined,
      executionError: undefined,
      messageId: undefined,
      version: undefined,
    })
  })

  it('uses todoId as fallback id', () => {
    const result = normalizeTasks([{ todoId: 'td1', title: 'Task' }])
    expect(result[0].id).toBe('td1')
  })

  it('preserves completed task', () => {
    const result = normalizeTasks([{ title: 'Done', completed: true, dueDate: '2025-12-01' }])
    expect(result[0].completed).toBe(true)
    expect(result[0].dueDate).toBe('2025-12-01')
  })
})

describe('Sync Data Normalization - normalizeFlows', () => {
  const normalizeFlows = (items: any[]): any[] => {
    return items
      .filter(item => item && (item.id || item.actionId || item.name))
      .map(item => ({
        id: item.id || item.actionId || item.name,
        name: item.name || item.actionId || 'Untitled flow',
        action: item.action || '',
        checked: item.checked ?? 0,
        icon: item.icon || 'workflow',
        label: item.label || 'frontend',
        description: item.description || '',
        isDefault: item.isDefault === true,
        priority: item.priority ?? 0,
        version: item.version,
      }))
  }

  it('filters out items without id, actionId, or name', () => {
    expect(normalizeFlows([{}, null])).toHaveLength(0)
  })

  it('normalizes flow with name', () => {
    const result = normalizeFlows([{ name: 'My Flow', action: 'send_message' }])
    expect(result[0].id).toBe('My Flow')
    expect(result[0].name).toBe('My Flow')
    expect(result[0].action).toBe('send_message')
  })

  it('uses actionId as fallback id and name', () => {
    const result = normalizeFlows([{ actionId: 'act1' }])
    expect(result[0].id).toBe('act1')
    expect(result[0].name).toBe('act1')
  })
})

describe('Sync Data Normalization - normalizePlugins', () => {
  const normalizePlugins = (items: any[]): any[] => {
    return items
      .filter(item => item && (item.id || item.pluginId || item.name) && item.webhookUrl)
      .map(item => ({
        id: item.id || item.pluginId || item.name,
        name: item.name || item.pluginId || 'Untitled plugin',
        icon: item.icon || 'plugin',
        webhookUrl: item.webhookUrl,
        credentialId: item.credentialId,
        scope: item.scope || 'all',
        position: item.position || 'right-of-name',
        enabled: item.enabled !== false,
        version: item.version,
      }))
  }

  it('filters out items without webhookUrl', () => {
    expect(normalizePlugins([{ name: 'P1' }])).toHaveLength(0)
  })

  it('normalizes plugin with webhookUrl', () => {
    const result = normalizePlugins([{ id: 'p1', name: 'CRM', webhookUrl: 'https://crm.webhook' }])
    expect(result[0]).toEqual({
      id: 'p1',
      name: 'CRM',
      icon: 'plugin',
      webhookUrl: 'https://crm.webhook',
      credentialId: undefined,
      scope: 'all',
      position: 'right-of-name',
      enabled: true,
      version: undefined,
    })
  })

  it('preserves enabled false', () => {
    const result = normalizePlugins([{ name: 'P', webhookUrl: 'http://w', enabled: false }])
    expect(result[0].enabled).toBe(false)
  })
})

describe('Sync - Settings merge logic', () => {
  const createSetting = (key: string, value: unknown, updatedAt?: string) => ({
    key,
    value,
    updatedAt: updatedAt ? new Date(updatedAt) : new Date(Number.NaN),
  })

  const planSync = (remoteSettings: any[], localSettings: any[]) => {
    return planSettingsSync(remoteSettings, localSettings)
  }

  it('upserts new settings not in local', () => {
    const plan = planSync(
      [createSetting('theme', 'dark', '2025-01-01')],
      []
    )
    expect(plan.toDownload).toHaveLength(1)
  })

  it('upserts when remote is newer', () => {
    const plan = planSync(
      [createSetting('theme', 'dark', '2025-06-01')],
      [createSetting('theme', 'light', '2025-01-01')]
    )
    expect(plan.toDownload).toHaveLength(1)
    expect(plan.conflicts).toBe(1)
  })

  it('skips when local is newer', () => {
    const plan = planSync(
      [createSetting('theme', 'dark', '2025-01-01')],
      [createSetting('theme', 'light', '2025-06-01')]
    )
    expect(plan.toUpload).toHaveLength(1)
    expect(plan.toDownload).toHaveLength(0)
  })

  it('lets the remote value win when timestamps are unavailable', () => {
    const plan = planSync(
      [createSetting('theme', 'dark')],
      [createSetting('theme', 'light')]
    )
    expect(plan.toDownload).toHaveLength(1)
  })
})

describe('Sync - Contact dirty detection (pushChanges filter)', () => {
  const findDirtyContacts = (contacts: any[], lastSync?: Date): any[] => {
    return contacts.filter(contact => {
      if (contact.version == null && contact.updatedAt == null) return true
      if (!lastSync) return true
      if (!contact.updatedAt) return true
      return contact.updatedAt > lastSync
    })
  }

  it('includes contacts with no version and no updatedAt', () => {
    const dirty = findDirtyContacts([{ id: '1' }])
    expect(dirty).toHaveLength(1)
  })

  it('includes all contacts when no lastSync', () => {
    const dirty = findDirtyContacts([{ id: '1', updatedAt: new Date('2020-01-01'), version: 1 }])
    expect(dirty).toHaveLength(1)
  })

  it('includes contacts updated after lastSync', () => {
    const lastSync = new Date('2025-01-01')
    const dirty = findDirtyContacts([
      { id: '1', updatedAt: new Date('2025-06-01'), version: 1 },
      { id: '2', updatedAt: new Date('2024-06-01'), version: 1 },
    ], lastSync)
    expect(dirty).toHaveLength(1)
    expect(dirty[0].id).toBe('1')
  })

  it('excludes contacts with updatedAt before lastSync', () => {
    const lastSync = new Date('2025-06-01')
    const dirty = findDirtyContacts([
      { id: '1', updatedAt: new Date('2025-01-01'), version: 1 },
    ], lastSync)
    expect(dirty).toHaveLength(0)
  })
})

describe('Sync - Version-based conflict resolution (applyRemoteContact)', () => {
  const shouldApplyRemote = (existing: any, remoteItem: any): boolean => {
    const localVersion = existing?.version ?? 0
    const remoteVersion = remoteItem.version ?? 0
    if (existing && localVersion >= remoteVersion) return false
    return true
  }

  it('applies when no existing local record', () => {
    expect(shouldApplyRemote(null, { version: 1 })).toBe(true)
  })

  it('applies when remote version is higher', () => {
    expect(shouldApplyRemote({ version: 1 }, { version: 2 })).toBe(true)
  })

  it('skips when local version is equal or higher', () => {
    expect(shouldApplyRemote({ version: 2 }, { version: 1 })).toBe(false)
    expect(shouldApplyRemote({ version: 2 }, { version: 2 })).toBe(false)
  })
})

describe('Sync - Contact custom data merge', () => {
  const DefaultCustomData = () => ({
    email: '',
    customTags: [],
    notes: '',
    linkId: '',
    language: '',
    lastMessage: '',
    lastMessageTimestamp: 0,
    functions: [],
  })

  const mergeCustomData = (remote?: any, local?: any) => {
    const defaults = DefaultCustomData()
    return { ...defaults, ...(local ?? {}), ...(remote ?? {}) }
  }

  it('returns defaults when both are empty', () => {
    const result = mergeCustomData()
    expect(result.email).toBe('')
    expect(result.customTags).toEqual([])
  })

  it('merges local data', () => {
    const result = mergeCustomData(undefined, { email: 'local@test.com', notes: 'local note' })
    expect(result.email).toBe('local@test.com')
    expect(result.notes).toBe('local note')
  })

  it('remote overrides local on conflict', () => {
    const result = mergeCustomData(
      { email: 'remote@test.com' },
      { email: 'local@test.com' }
    )
    expect(result.email).toBe('remote@test.com')
  })

  it('preserves local fields not in remote', () => {
    const result = mergeCustomData(
      { email: 'remote@test.com' },
      { notes: 'local note' }
    )
    expect(result.email).toBe('remote@test.com')
    expect(result.notes).toBe('local note')
  })
})

describe('Sync - loadSyncSettings defaults', () => {
  const getDefaultSettings = () => ({
    enabled: true,
    autoSync: true,
    syncInterval: 5,
    conflictResolution: 'server' as const,
    lastSyncTimestamp: null,
    incrementalSync: true,
    language: 'zh-CN',
    batchSize: 50,
  })

  it('has correct defaults', () => {
    const settings = getDefaultSettings()
    expect(settings.enabled).toBe(true)
    expect(settings.syncInterval).toBe(5)
    expect(settings.batchSize).toBe(50)
    expect(settings.conflictResolution).toBe('server')
  })

  it('merges stored settings with defaults', () => {
    const defaults = getDefaultSettings()
    const stored = { syncInterval: 10, batchSize: 100 }
    const merged = {
      ...defaults,
      ...stored,
      incrementalSync: stored.incrementalSync !== undefined ? stored.incrementalSync : true,
      language: stored.language || 'zh-CN',
      batchSize: stored.batchSize || 50,
    }
    expect(merged.syncInterval).toBe(10)
    expect(merged.batchSize).toBe(100)
    expect(merged.incrementalSync).toBe(true)
  })
})
