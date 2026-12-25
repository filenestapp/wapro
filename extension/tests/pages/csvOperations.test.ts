import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { useCsvOperations } from '../../src/pages/BulkMessage/hooks/useCsvOperations'
import { contactService } from '../../src/services/contactService'
import { campaignService } from '../../src/services/campaignService'
import { watchCampaignDeletion } from '../../src/services/deletedCampaign'
import type { DbContact } from '../../src/types/whatsapp'
import { replacePlaceholders } from '../../src/utils/functions'

vi.mock('../../src/services/contactService', () => ({ contactService: { create: vi.fn(async contact => contact), notImported: vi.fn(() => []) } }))
vi.mock('../../src/services/deletedCampaign', () => ({ watchCampaignDeletion: vi.fn(() => async () => false) }))
vi.mock('../../src/utils/database', async original => ({ ...await original<object>(), getCurrentDatabase: () => ({ name: 'test' }) }))
const store = vi.hoisted(() => ({ campaign: null as any, write: vi.fn() }))
vi.mock('../../src/services/campaignService', async () => ({
  campaignService: {
    create: vi.fn(async (data) => structuredClone(store.campaign = structuredClone(data))),
    change: (await import('../helpers/campaignChange')).changeWith(() => store.campaign, async (id, patch) => {
      store.write(id, structuredClone(patch))
      return structuredClone(store.campaign = { ...store.campaign, ...structuredClone(patch) })
    }),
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

async function openCsvConfirmation(messageConfig: { messageContent: string; randomTexts: string[] }, contacts: any[] = [{ id: '12025550101@c.us' }]) {
  const showAlert = vi.fn()
  const messages: string[] = []
  const sendMessage = vi.fn(async (contact: DbContact, message: string, ...rest: any[]) => {
    await rest.at(-1)()
    messages.push(replacePlaceholders(message, contact))
    return { messageSendResult: 'OK' }
  })
  const { result } = renderHook(() => useCsvOperations(
    contacts, [], new Set(), vi.fn(), vi.fn(), 'personal',
    showAlert, vi.fn(), vi.fn(), (key: string, values?: any) => (values?.numbers ? `${key} ${values.numbers}` : key), sendMessage, null, messageConfig,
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
    expect(watchCampaignDeletion).toHaveBeenLastCalledWith(expect.objectContaining({ id: store.campaign.id }))
    expect(messages).toEqual(['Hi First'])
    expect(showAlert).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'campaignDeletedStopped' }))
    expect(store.write).not.toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ status: 'completed' }))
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
    expect(store.write).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      contactResults: expect.arrayContaining([expect.objectContaining({
        status: 'failed', error: 'SEND_UNCONFIRMED', messageContent: '{message}2',
      })]),
    }))
    expect(campaignService.create).toHaveBeenCalledWith(expect.objectContaining({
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
    expect(campaignService.create).not.toHaveBeenCalled()
  })
})

it('a file is refused if the other ID of a number is blocked, also if the number is not saved', async () => {
  const { result, showAlert, messages } = await openCsvConfirmation({ messageContent: 'Hi', randomTexts: ['Hi'] },
    [{ id: '7@lid', contactInfo: { id: '7@lid', isContactBlocked: true, duplicateIds: ['12025550101@c.us'] } }])
  vi.mocked(campaignService.create).mockClear()
  await act(() => result.current.confirmCsvSend())
  expect(showAlert).toHaveBeenCalledWith(expect.objectContaining({ message: 'csvBlockedNumbers 12025550101' }))
  expect(messages).toEqual([])
  expect(campaignService.create).not.toHaveBeenCalled()
})

describe('a typed phone number of somebody that the import left out', () => {
  const named = (id: string, name: string, duplicateIds: string[] = []) => ({ id, contactInfo: { id, name, duplicateIds } }) as any
  it.each([
    ['has the name that WhatsApp knows', [named('12025550101@c.us', 'Ann')], 'Ann'],
    ['also under the other ID', [named('1@lid', 'Ann', ['12025550101@c.us'])], 'Ann'],
    ['keeps the number if there is no name', [{ id: '12025550101@c.us', contactInfo: { phone: '12025550101' } }] as any, '+1 202 555 0101'],
    ['keeps the number of somebody else', [named('2@lid', 'Bob')], '+1 202 555 0101'],
  ])('%s', async (_name, left, name) => {
    vi.mocked(contactService.notImported).mockReturnValue(left)
    vi.mocked(contactService.create).mockClear()
    const { result } = renderHook(() => useCsvOperations([], [], new Set(), vi.fn(), vi.fn(), 'personal', vi.fn(), vi.fn(), vi.fn(), (key: string) => key, vi.fn()))
    act(() => result.current.setPhoneInputText('+1 202 555 0101'))
    await act(() => result.current.processPhoneNumbers())
    expect(vi.mocked(contactService.create).mock.calls[0][0].contactInfo).toMatchObject({ name, formattedName: name })
  })
})
