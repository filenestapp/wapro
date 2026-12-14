import { describe, it, expect } from 'vitest'

const calculateStats = (campaigns: any[], period: string) => {
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const weekStart = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000)
  const monthStart = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000)

  let startDate: Date
  switch (period) {
    case 'daily': startDate = today; break
    case 'weekly': startDate = weekStart; break
    case 'monthly': startDate = monthStart; break
    default: startDate = today
  }

  const stats = { campaigns: 0, messages: 0, success: 0, failed: 0, scheduled: 0, paused: 0 }

  const filteredCampaigns = campaigns.filter(c => new Date(c.createdAt || 0) >= startDate)

  filteredCampaigns.forEach(campaign => {
    const contactCount = campaign.contactIds?.length || 0
    const totalMessage = (campaign.messageContent?.trim() ? 1 : 0) + (campaign.messageMedia?.length || 0)
    const messageCount = contactCount * totalMessage
    const successCount = campaign.successCount || 0

    const isScheduled = campaign.status === 'scheduled'
    const isPausedCampaign = campaign.status === 'paused'
    const isRunningCampaign = campaign.status === 'running'

    let failedCount = 0
    if (!isScheduled && !isPausedCampaign) {
      failedCount = Math.max(0, campaign.failedCount ?? (messageCount - successCount))
    }

    stats.campaigns++

    if (isScheduled) {
      stats.scheduled += messageCount || 0
    } else if (isPausedCampaign || isRunningCampaign) {
      const remainingMessages = Math.max(0, messageCount - successCount)
      stats.paused += remainingMessages
      stats.messages += successCount
      stats.success += successCount
      if (campaign.status === 'failed') {
        stats.failed += failedCount
      }
    } else {
      stats.messages += messageCount
      stats.success += successCount
      stats.failed += failedCount
    }
  })

  return stats
}

describe('calculateStats', () => {
  it('returns zero stats for empty campaigns', () => {
    const stats = calculateStats([], 'daily')
    expect(stats.campaigns).toBe(0)
    expect(stats.messages).toBe(0)
    expect(stats.success).toBe(0)
    expect(stats.failed).toBe(0)
  })

  it('counts completed campaign correctly', () => {
    const campaigns = [{
      createdAt: new Date().toISOString(),
      status: 'completed',
      contactIds: ['a', 'b', 'c'],
      messageContent: 'Hello',
      messageMedia: [],
      successCount: 3,
      failedCount: 0,
    }]
    const stats = calculateStats(campaigns, 'daily')
    expect(stats.campaigns).toBe(1)
    expect(stats.messages).toBe(3)
    expect(stats.success).toBe(3)
    expect(stats.failed).toBe(0)
  })

  it('counts failed messages from failedCount', () => {
    const campaigns = [{
      createdAt: new Date().toISOString(),
      status: 'completed',
      contactIds: ['a', 'b', 'c'],
      messageContent: 'Hello',
      messageMedia: [],
      successCount: 2,
      failedCount: 1,
    }]
    const stats = calculateStats(campaigns, 'daily')
    expect(stats.failed).toBe(1)
  })

  it('infers failed count when failedCount is missing', () => {
    const campaigns = [{
      createdAt: new Date().toISOString(),
      status: 'completed',
      contactIds: ['a', 'b', 'c'],
      messageContent: 'Hello',
      messageMedia: [],
      successCount: 1,
    }]
    const stats = calculateStats(campaigns, 'daily')
    expect(stats.failed).toBe(2)
  })

  it('counts scheduled campaign in scheduled field', () => {
    const campaigns = [{
      createdAt: new Date().toISOString(),
      status: 'scheduled',
      contactIds: ['a', 'b'],
      messageContent: 'Hello',
      messageMedia: [],
      successCount: 0,
    }]
    const stats = calculateStats(campaigns, 'daily')
    expect(stats.scheduled).toBe(2)
    expect(stats.messages).toBe(0)
  })

  it('counts paused campaign with remaining messages', () => {
    const campaigns = [{
      createdAt: new Date().toISOString(),
      status: 'paused',
      contactIds: ['a', 'b', 'c'],
      messageContent: 'Hello',
      messageMedia: [],
      successCount: 1,
    }]
    const stats = calculateStats(campaigns, 'daily')
    expect(stats.paused).toBe(2)
    expect(stats.success).toBe(1)
    expect(stats.messages).toBe(1)
  })

  it('counts running campaign like paused', () => {
    const campaigns = [{
      createdAt: new Date().toISOString(),
      status: 'running',
      contactIds: ['a', 'b'],
      messageContent: 'Hello',
      messageMedia: [],
      successCount: 1,
    }]
    const stats = calculateStats(campaigns, 'daily')
    expect(stats.paused).toBe(1)
    expect(stats.success).toBe(1)
  })

  it('counts media messages per contact', () => {
    const campaigns = [{
      createdAt: new Date().toISOString(),
      status: 'completed',
      contactIds: ['a'],
      messageContent: 'Hello',
      messageMedia: [{ id: 1 }, { id: 2 }],
      successCount: 3,
      failedCount: 0,
    }]
    const stats = calculateStats(campaigns, 'daily')
    expect(stats.messages).toBe(3)
  })

  it('filters campaigns by period - daily', () => {
    const oldDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
    const campaigns = [{
      createdAt: oldDate,
      status: 'completed',
      contactIds: ['a'],
      messageContent: 'Hello',
      successCount: 1,
    }]
    const stats = calculateStats(campaigns, 'daily')
    expect(stats.campaigns).toBe(0)
  })

  it('includes old campaigns in monthly period', () => {
    const oldDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString()
    const campaigns = [{
      createdAt: oldDate,
      status: 'completed',
      contactIds: ['a'],
      messageContent: 'Hello',
      successCount: 1,
    }]
    const stats = calculateStats(campaigns, 'monthly')
    expect(stats.campaigns).toBe(1)
  })

  it('aggregates multiple campaigns', () => {
    const now = new Date().toISOString()
    const campaigns = [
      { createdAt: now, status: 'completed', contactIds: ['a'], messageContent: 'Hi', successCount: 1, failedCount: 0 },
      { createdAt: now, status: 'completed', contactIds: ['b', 'c'], messageContent: 'Hey', successCount: 2, failedCount: 0 },
    ]
    const stats = calculateStats(campaigns, 'daily')
    expect(stats.campaigns).toBe(2)
    expect(stats.messages).toBe(3)
    expect(stats.success).toBe(3)
  })

  it('handles campaigns with no messageContent or media', () => {
    const campaigns = [{
      createdAt: new Date().toISOString(),
      status: 'completed',
      contactIds: ['a'],
      messageContent: '',
      messageMedia: [],
      successCount: 0,
    }]
    const stats = calculateStats(campaigns, 'daily')
    expect(stats.messages).toBe(0)
    expect(stats.failed).toBe(0)
  })

  it('handles campaign with no contactIds', () => {
    const campaigns = [{
      createdAt: new Date().toISOString(),
      status: 'completed',
      messageContent: 'Hello',
      successCount: 0,
    }]
    const stats = calculateStats(campaigns, 'daily')
    expect(stats.campaigns).toBe(1)
    expect(stats.messages).toBe(0)
  })
})
