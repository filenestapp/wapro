import { vi } from 'vitest'

export function mockCampaignService() {
  const campaigns: Record<string, any> = {}
  const spies = {
    getCampaign: vi.fn((id: string) => campaigns[id] || null),
    updateCampaign: vi.fn((id: string, data: any) => {
      if (campaigns[id]) {
        campaigns[id] = { ...campaigns[id], ...data }
      }
      return campaigns[id] || { id, ...data }
    }),
    addCampaign: vi.fn((data: any) => {
      const id = data.id || `camp_${Date.now()}`
      campaigns[id] = { id, ...data }
      return campaigns[id]
    }),
  }
  return { campaigns, spies }
}

export function mockContactService(contactMap: Record<string, any> = {}) {
  return {
    get: vi.fn((id: string) => contactMap[id] || null),
    list: vi.fn(() => Object.values(contactMap)),
  }
}

export function mockWhatsappService() {
  const callLog: Array<{ type: string; args: any }> = []
  const responseMap: Record<string, any> = {
    SEND_MESSAGE: { success: true },
    SEND_FILE_MESSAGE: { success: true },
    SEND_LIST_MESSAGE: { success: true },
    SEND_EVENT_MESSAGE: { success: true },
  }

  return {
    callLog,
    responseMap,
    request: vi.fn((type: string, args: any) => {
      callLog.push({ type, args })
      const response = responseMap[type]
      if (response instanceof Error) throw response
      return response
    }),
    setResponse(type: string, response: any) {
      responseMap[type] = response
    },
    clearLog() {
      callLog.length = 0
    },
  }
}

export function mockMessageIndexService() {
  const entries: Array<{ contactId: string; messageId: string; campaignId: string }> = []
  return {
    entries,
    addEntry: vi.fn((contactId: string, messageId: string, campaignId: string) => {
      entries.push({ contactId, messageId, campaignId })
    }),
  }
}
