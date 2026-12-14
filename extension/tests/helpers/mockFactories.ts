import { vi } from 'vitest'

export function createMockCampaign(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    id: 'camp_1',
    name: 'Test Campaign',
    status: 'running',
    contactIds: ['6512345678@c.us', '6587654321@c.us'],
    messageContent: 'Hello {name}!',
    messageMedia: [],
    contactResults: null,
    successCount: 0,
    failedCount: 0,
    createdAt: new Date().toISOString(),
    messageDelay: 10,
    ...overrides,
  }
}

export function createMockContact(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    id: '6512345678@c.us',
    contactInfo: {
      name: 'Alice',
      displayName: 'Alice Smith',
      phone: '6512345678',
      pushname: 'Alice',
      serverName: 'Personal',
      spam: false,
      isContactBlocked: false,
      labels: [],
      profilePicThumb: null,
    },
    customData: {
      birthday: null,
      customTags: [],
      ced: null,
    },
    ...overrides,
  }
}

export function createMockMessage(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    id: 'true_12345_6512345678@c.us',
    body: 'Hello',
    from: '6512345678@c.us',
    fromMe: false,
    fromName: 'Alice',
    type: 'chat',
    timestamp: 1700000000,
    hasMedia: false,
    chatId: '6512345678@c.us',
    ...overrides,
  }
}

export function createMockDbAction(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    id: 'action_1',
    name: 'Send Message',
    type: 'sendMessage',
    config: {},
    enabled: true,
    ...overrides,
  }
}
