import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { useCsvOperations } from '../../src/pages/BulkMessage/hooks/useCsvOperations'
import { campaignService } from '../../src/services/campaignService'
import { watchCampaignDeletion } from '../../src/services/deletedCampaign'
import type { DbContact } from '../../src/types/whatsapp'
import { replacePlaceholders } from '../../src/utils/functions'

vi.mock('../../src/services/contactService', () => ({ contactService: {} }))
vi.mock('../../src/services/deletedCampaign', () => ({ watchCampaignDeletion: vi.fn(() => async () => false) }))
vi.mock('../../src/services/campaignService', () => ({
  campaignService: {
    addCampaign: vi.fn(async () => ({ id: 'csv-campaign' })),
    updateCampaign: vi.fn(async (id, patch) => structuredClone({ id, status: 'running', ...patch })),
  },
}))

const normalizePhoneNumber = (phone: string) => {
  const cleanPhone = phone.replace(/[^0-9]/g, '')
  if (!cleanPhone || !/^\d+$/.test(cleanPhone)) return null
  if (cleanPhone.length < 8) return null
  if (cleanPhone.length === 8) return `65${cleanPhone}`
  return cleanPhone
}

describe('normalizePhoneNumber', () => {
  it('adds 65 prefix for 8-digit number', () => {
    expect(normalizePhoneNumber('12345678')).toBe('6512345678')
  })

  it('keeps number with country code unchanged', () => {
    expect(normalizePhoneNumber('6512345678')).toBe('6512345678')
  })

  it('strips non-numeric characters', () => {
    expect(normalizePhoneNumber('+65-1234-5678')).toBe('6512345678')
  })

  it('strips spaces', () => {
    expect(normalizePhoneNumber('65 1234 5678')).toBe('6512345678')
  })

  it('returns null for less than 8 digits', () => {
    expect(normalizePhoneNumber('1234567')).toBeNull()
  })

  it('returns null for empty string', () => {
    expect(normalizePhoneNumber('')).toBeNull()
  })

  it('returns null for all non-numeric', () => {
    expect(normalizePhoneNumber('abcdefgh')).toBeNull()
  })

  it('returns null for single digit', () => {
    expect(normalizePhoneNumber('1')).toBeNull()
  })

  it('handles international format with +', () => {
    expect(normalizePhoneNumber('+8613812345678')).toBe('8613812345678')
  })

  it('handles numbers with dashes', () => {
    expect(normalizePhoneNumber('1234-5678')).toBe('6512345678')
  })

  it('handles numbers with parentheses', () => {
    expect(normalizePhoneNumber('(65) 1234-5678')).toBe('6512345678')
  })

  it('returns exactly 8 digits with 65 prefix', () => {
    expect(normalizePhoneNumber('91234567')).toBe('6591234567')
  })

  it('handles long international number', () => {
    expect(normalizePhoneNumber('14155552671')).toBe('14155552671')
  })
})

async function openCsvConfirmation(messageConfig: { messageContent: string; randomTexts: string[] }) {
  const showAlert = vi.fn()
  const messages: string[] = []
  const sendMessage = vi.fn(async (contact: DbContact, message: string) => {
    messages.push(replacePlaceholders(message, contact))
    return { messageSendResult: 'OK' }
  })
  const { result } = renderHook(() => useCsvOperations(
    [{ id: '12025550101@c.us' }], [], new Set(), vi.fn(), vi.fn(), 'personal',
    showAlert, vi.fn(), vi.fn(), (key: string) => key, sendMessage, null, messageConfig,
  ))
  const file = new File([
    'phone,message\n12025550101,First\n12025550101,Second\n12025550101,Third',
  ], 'recipients.csv', { type: 'text/csv' })

  act(() => result.current.handleCsvUpload({ target: { files: [file], value: '' } }))
  await waitFor(() => expect(result.current.showCsvConfirm).toBe(true))

  return { result, showAlert, messages }
}

describe('a CSV campaign that is deleted while it is sent', () => {
  it('stops before the next message and says why', async () => {
    const { result, showAlert, messages } = await openCsvConfirmation({ messageContent: '', randomTexts: ['Hi {message}'] })
    vi.mocked(watchCampaignDeletion).mockReturnValueOnce(async () => messages.length === 1)
    vi.useFakeTimers()
    try {
      await act(async () => {
        const sending = result.current.confirmCsvSend()
        await vi.runAllTimersAsync()
        await sending
      })
    } finally {
      vi.useRealTimers()
    }
    expect(watchCampaignDeletion).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'csv-campaign' }))
    expect(messages).toEqual(['Hi First'])
    expect(showAlert).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'campaignDeletedStopped' }))
    expect(campaignService.updateCampaign).not.toHaveBeenCalledWith('csv-campaign', expect.objectContaining({ status: 'completed' }))
    expect(result.current.csvSending).toBe(false)
  })
})

describe('CSV confirmation in random text mode', () => {
  it('selects a nonblank variant for each row and fills it from that row', async () => {
    const variants = ['{message}', '{message}2', '{message}3']
    const { result, messages } = await openCsvConfirmation({
      messageContent: '',
      randomTexts: [' ', ...variants, ''],
    })
    const random = vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0.5).mockReturnValueOnce(0.9)
    vi.useFakeTimers()

    try {
      await act(async () => {
        const sending = result.current.confirmCsvSend()
        await vi.runAllTimersAsync()
        await sending
      })
    } finally {
      random.mockRestore()
      vi.useRealTimers()
    }

    expect(messages).toEqual(['First', 'Second2', 'Third3'])
    expect(campaignService.updateCampaign).toHaveBeenCalledWith('csv-campaign', expect.objectContaining({
      contactResults: expect.arrayContaining([expect.objectContaining({
        status: 'failed', error: 'csvUnconfirmed', messageContent: '{message}2',
      })]),
    }))
    expect(campaignService.addCampaign).toHaveBeenCalledWith(expect.objectContaining({
      messageContent: JSON.stringify(variants),
    }))
  })

  it('requires a nonblank variant even when the regular editor has content', async () => {
    const { result, showAlert, messages } = await openCsvConfirmation({
      messageContent: 'Hidden regular text',
      randomTexts: [' ', ''],
    })

    await act(() => result.current.confirmCsvSend())

    expect(showAlert).toHaveBeenCalledWith(expect.objectContaining({ message: 'messageContentRequired' }))
    expect(messages).toEqual([])
    expect(campaignService.addCampaign).not.toHaveBeenCalled()
  })
})
