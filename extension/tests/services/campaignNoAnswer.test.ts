import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { EventListener } from '../../content/listener/EventListener'
import { WAProService } from '../../content/services/WAProService'
import { createWAProProxy } from '../../content/utils/waProProxy'
import { useCsvOperations } from '../../src/pages/BulkMessage/hooks/useCsvOperations'
import { apiClient } from '../../src/services/apiClient'
import { authService } from '../../src/services/authService'
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider'
import { createSendCampaignMessage } from '../../src/services/sendCampaignMessage'
import whatsappService from '../../src/services/whatsapp'
import { closeAllDatabases, db, initializeDatabase } from '../../src/utils/database'

// The whole way of a message, from the panel through the content script to the page and back. Only the page is not real.
const contacts = Array.from({ length: 5 }, (_, i) => `1202555010${i}@c.us`)
const results = async () => (Object.values((await db.campaigns.toArray())[0].contactResults!) as any[]).flat().map(({ status, error }) => error ?? status)
type Page = (method: string, args: any[]) => unknown
/** What the page answers. Nothing if it returns undefined, and an error if it throws. */
let page: Page
let asked: string[]
let handlers: Array<(event: MessageEvent) => void>
let databases = 0
const deliver = (data: unknown) => { window.dispatchEvent(new MessageEvent('message', { data })) }

beforeEach(async () => {
  await initializeDatabase(`no-answer-${databases++}`)
  await db.settings.put({ key: 'cloudSyncEnabled', value: false } as any)
  await db.contacts.bulkAdd(contacts.map(id => ({ id, contactInfo: { id, name: id }, customData: {} })) as any)
  asked = []
  const state = authService.getState()
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, lastPermissions: { operations: { 'bulk-message:send': true } } }) as any)
  vi.spyOn(apiClient, 'request').mockResolvedValue({ code: 0, data: {} } as any)

  // Two minutes without an answer of the page are over at once.
  const wait = window.setTimeout.bind(window)
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number, ...args: any[]) => wait(run, ms === 120_000 ? 20 : ms === 2000 ? 0 : ms, ...args)) as any)
  const add = vi.spyOn(window, 'addEventListener')
  delete (window as any).__waPlusEventListenerInitialized
  new EventListener({ sendToIframe: (message: any) => whatsappService.handleResponse(structuredClone(message)), closeDrawer: () => {} } as any, createWAProProxy(), {}).init()
  handlers = add.mock.calls.filter(([type]) => type === 'message').map(([, handler]) => handler as any)
  add.mockRestore()
  vi.mocked(window.parent.postMessage).mockImplementation(((message: any) => {
    if (message.type === 'WA_REQUEST') deliver(structuredClone(message))
  }) as any)
  vi.spyOn(window, 'postMessage').mockImplementation(((message: any) => {
    if (message.type !== 'WA_PLUS_REQUEST') return
    const { method, args } = message.payload
    asked.push(method)
    void (async () => {
      let payload
      try {
        const result = await page(method, args)
        if (result === undefined) return
        payload = { result }
      } catch (error) { payload = { error: (error as Error).message } }
      wait(() => deliver({ type: 'WA_PLUS_RESPONSE', requestId: message.requestId, payload }), 0)
    })()
  }) as any)
})
afterEach(() => {
  handlers.forEach(handler => window.removeEventListener('message', handler))
  delete (window as any).__waPlusEventListenerInitialized
  delete (window as any).WPP
  vi.restoreAllMocks()
})
afterAll(() => closeAllDatabases())

const send = async (fields = {}) => {
  await hybridDataProvider.campaigns.create({ id: 'c', name: 'Offer', status: 'running', contactIds: contacts, messageContent: 'Hello', contactResults: [], ...fields } as any)
  return Object.assign(createSendCampaignMessage((await db.campaigns.get('c'))!, 10), { makeDelay: async () => {} }).process()
}
const unconfirmed = Array(3).fill('SEND_UNCONFIRMED')

it.each([
  ['text', {}, 'sendMessage'],
  ['list', { messageContent: JSON.stringify({ messageType: 'list', buttonText: 'Open', description: 'D', sections: [{ title: '', rows: [{ title: 'R' }] }] }) }, 'sendListMessage'],
  ['event', { messageContent: JSON.stringify({ messageType: 'event', name: 'N', description: 'D', startTime: '2030-01-01T10:00' }) }, 'sendEventMessage'],
  ['file', { messageContent: '', messageMedia: [{ name: 'a', type: 'image/png', data: 'data:image/png;base64,AA==' }] }, 'sendFileMessage'],
])('a page that does not answer a %s leaves it unconfirmed, and the third one pauses', async (_, fields, method) => {
  page = called => called === 'openChat' ? true : undefined
  expect(await send(fields)).toMatchObject({ status: 'paused', failureReason: 'WHATSAPP_NOT_ANSWERING', failedCount: 3 })
  expect(await results()).toEqual([...unconfirmed, 'pending', 'pending'])
  expect(asked.filter(name => name === method)).toHaveLength(3)
})

it('an error of the page is an answer', async () => {
  page = called => { if (called === 'openChat') return true; throw new Error('No such number') }
  expect(await send()).toMatchObject({ status: 'completed', failedCount: 5 })
  expect(await results()).toEqual(Array(5).fill('No such number'))
})

it('leaves ERROR_UNKNOWN text unconfirmed and skips it on resume', async () => {
  const sendTextMessage = vi.fn()
    .mockResolvedValueOnce({ sendMsgResult: { messageSendResult: 'ERROR_NETWORK' } })
    .mockResolvedValueOnce({ sendMsgResult: null })
    .mockResolvedValueOnce({ id: 'queued', ack: 1, sendMsgResult: { messageSendResult: 'ERROR_UNKNOWN' } })
    .mockResolvedValue({ id: 'sent', sendMsgResult: { messageSendResult: 'OK' } })
  ;(window as any).WPP = { chat: { sendTextMessage } }
  page = (called, [id, text]) => called === 'openChat' ? true : WAProService.getInstance().sendMessage(id, text)
  const paused = await send()
  expect(await results()).toEqual([...unconfirmed, 'pending', 'pending'])
  const sender = Object.assign(createSendCampaignMessage(paused, 10), { makeDelay: async () => {} })
  expect(await sender.resume()).toMatchObject({ status: 'completed', successCount: 2 })
  expect(await results()).toEqual([...unconfirmed, 'success', 'success'])
  expect(sendTextMessage.mock.calls.map(([id]) => id)).toEqual(contacts)
})

it('requires OK for text success and preserves the network error shown to the user', async () => {
  const service = WAProService.getInstance()
  const sendTextMessage = vi.fn()
  ;(window as any).WPP = { chat: { sendTextMessage } }
  for (const code of ['ERROR_UNKNOWN', 'ERROR_EXPIRED', 'ERROR_CANCELLED', 'ERROR_UPLOAD', 'other', 'ERROR_NETWORK', 'OK']) {
    sendTextMessage.mockResolvedValueOnce({ id: 'm', ack: 1, sendMsgResult: { messageSendResult: code, t: 42 } })
    const expected = ['OK', 'ERROR_NETWORK'].includes(code) ? code : 'Message send no result'
    expect(await service.sendMessage(contacts[0], 'Hello')).toEqual({ outcome: code === 'OK' ? 'sent' : 'unconfirmed', id: 'm', ack: 1, messageSendResult: expected, t: 42 })
  }
})

function sendFiles(sendFileMessage: ReturnType<typeof vi.fn>) {
  ;(window as any).WPP = { chat: { sendFileMessage } }
  const service = WAProService.getInstance()
  page = (called, [id, file, caption]) => called === 'openChat' ? true : service.sendFileMessage(id, file, caption)
  return send({ messageContent: '', messageMedia: [{ name: 'a', type: 'image/png', data: 'data:image/png;base64,AA==' }] })
}

it('keeps file validation errors failed and rejections before and after registration unconfirmed', async () => {
  const tooLarge = Object.assign(new Error('File too large'), { code: 'file_too_large' })
  const sendFileMessage = vi.fn()
    .mockRejectedValueOnce(tooLarge)
    .mockRejectedValueOnce(new Error('Connection lost'))
    .mockImplementationOnce(async () => ({ id: 'registered', sendMsgResult: Promise.reject(tooLarge) }))
    .mockRejectedValueOnce(Object.assign(new Error('Invalid recipient'), { code: 'invalid_wid' }))
    .mockRejectedValueOnce(Object.assign(new Error('No chat'), { code: 'chat_not_found' }))
  const campaign = await sendFiles(sendFileMessage)
  expect(campaign).toMatchObject({ status: 'completed', successCount: 0, failedCount: 5 })
  expect(sendFileMessage).toHaveBeenCalledTimes(5)
  expect(await results()).toEqual(['File too large', 'SEND_UNCONFIRMED', 'SEND_UNCONFIRMED', 'Invalid recipient', 'No chat'])
})

it('fails locally before sending and pauses after three consecutive unclear file sends', async () => {
  const sendFileMessage = vi.fn()
    .mockRejectedValueOnce('OK')
    .mockRejectedValueOnce({ code: 400 })
    .mockImplementationOnce(async () => ({ id: 'registered', sendMsgResult: Promise.reject(new Error('Lost ack')) }))
  vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Cannot read file'))
  const campaign = await sendFiles(sendFileMessage)
  expect(campaign).toMatchObject({ status: 'paused', failureReason: 'WHATSAPP_NOT_ANSWERING', successCount: 0 })
  expect(sendFileMessage).toHaveBeenCalledTimes(3)
  expect(await results()).toEqual(['Cannot read file', ...unconfirmed, 'pending'])
})

it('keeps missing file results and network errors unconfirmed', async () => {
  await sendFiles(vi.fn()
    .mockResolvedValueOnce({ sendMsgResult: { messageSendResult: 'ERROR_NETWORK' } })
    .mockResolvedValueOnce({ sendMsgResult: null })
    .mockResolvedValueOnce(undefined))
  expect(await results()).toEqual([...unconfirmed, 'pending', 'pending'])
})

it('only accepts an explicit OK result for a file, including after registration', async () => {
  const service = WAProService.getInstance()
  const file = new File(['a'], 'a.txt', { type: 'text/plain' })
  const sendFileMessage = vi.fn()
  ;(window as any).WPP = { chat: { sendFileMessage } }
  for (const code of ['ERROR_UNKNOWN', 'ERROR_EXPIRED', 'ERROR_CANCELLED', 'ERROR_UPLOAD', 'ERROR_NETWORK', 'other']) {
    sendFileMessage.mockResolvedValueOnce({ id: 'queued', ack: 1, sendMsgResult: { messageSendResult: code } })
    expect((await service.sendFileMessage(contacts[0], file)).messageSendResult).toBe('Message send no result')
  }
  sendFileMessage.mockResolvedValueOnce({ id: 'sent', ack: 1, sendMsgResult: { messageSendResult: 'OK', t: 42 } })
  expect(await service.sendFileMessage(contacts[0], file)).toEqual({ outcome: 'sent', id: 'sent', ack: 1, messageSendResult: 'OK', t: 42 })
})

it('fails before queueing when a send method is missing or the data URL is invalid', async () => {
  const service = WAProService.getInstance()
  const file = new File(['a'], 'a.txt', { type: 'text/plain' })
  ;(window as any).WPP = { chat: {} }
  expect((await service.sendFileMessage(contacts[0], file)).messageSendResult).toBe('File message send failed')
  expect((await service.sendMessage(contacts[0], 'Hello')).messageSendResult).toBe('Message send failed')
  ;(window as any).WPP.chat.sendFileMessage = vi.fn().mockRejectedValue('invalid_data_url')
  expect((await service.sendFileMessage(contacts[0], file)).messageSendResult).toBe('invalid_data_url')
})

it('keeps rejected text acknowledgements unconfirmed and resumes only pending recipients', async () => {
  const sendTextMessage = vi.fn()
    .mockRejectedValueOnce(new Error('Lost acknowledgement'))
    .mockImplementationOnce(async () => ({
      id: 'queued', sendMsgResult: Promise.reject(Object.assign(new Error('Late error'), { code: 'invalid_wid' })),
    }))
    .mockRejectedValueOnce('OK')
    .mockResolvedValue({ id: 'sent', sendMsgResult: { messageSendResult: 'OK' } })
  ;(window as any).WPP = { chat: { sendTextMessage } }
  page = (called, [id, text]) => called === 'openChat' ? true : WAProService.getInstance().sendMessage(id, text)
  const paused = await send()
  expect(paused).toMatchObject({ status: 'paused', failureReason: 'WHATSAPP_NOT_ANSWERING' })
  expect(await results()).toEqual([...unconfirmed, 'pending', 'pending'])
  const sender = Object.assign(createSendCampaignMessage(paused, 10), { makeDelay: async () => {} })
  expect(await sender.resume()).toMatchObject({ status: 'completed', successCount: 2 })
  expect(await results()).toEqual([...unconfirmed, 'success', 'success'])
  expect(sendTextMessage.mock.calls.map(([id]) => id)).toEqual(contacts)
})

it('keeps text validation failures as text and never interprets their messages as outcomes', async () => {
  const sendTextMessage = vi.fn()
  ;(window as any).WPP = { chat: { sendTextMessage } }
  const service = WAProService.getInstance()
  sendTextMessage.mockRejectedValueOnce(Object.assign(new Error('Invalid mentions'), { code: 'mentioned_list_is_not_array' }))
  expect((await service.sendMessage(contacts[0], 'Hello')).messageSendResult).toBe('Invalid mentions')
  for (const reason of ['OK', 'ERROR_NETWORK', 'ERROR_UNKNOWN', 'Message send no result', 'SEND_UNCONFIRMED']) {
    sendTextMessage.mockRejectedValueOnce(Object.assign(new Error(reason), { code: 'invalid_wid' }))
    expect((await service.sendMessage(contacts[0], 'Hello')).messageSendResult).toBe(`Message send failed: ${reason}`)
  }
})

it('does not repeat an uncertain text after falling back from an unusable quote', async () => {
  const sendTextMessage = vi.fn()
    .mockRejectedValueOnce(Object.assign(new Error('Gone'), { code: 'msg_not_found' }))
    .mockRejectedValueOnce(new Error('Lost acknowledgement'))
  ;(window as any).WPP = { chat: { sendTextMessage, getMessageById: async () => ({}) } }
  expect(await WAProService.getInstance().sendMessage(contacts[0], 'Hello', { quotedMsg: 'm' }))
    .toMatchObject({ messageSendResult: 'Message send no result', quotedMsgFallback: true })
  expect(sendTextMessage.mock.calls.map(([, , options]) => options.quotedMsg)).toEqual(['m', undefined])
})

it('uses the fallback for empty validation errors', async () => {
  const sendTextMessage = vi.fn()
    .mockRejectedValueOnce(Object.assign(new Error(), { code: 'invalid_wid' }))
    .mockRejectedValueOnce({ code: 'chat_not_found' })
  ;(window as any).WPP = { chat: { sendTextMessage } }
  const service = WAProService.getInstance()
  for (const id of contacts.slice(0, 2)) {
    expect(await service.sendMessage(id, 'Hello')).toEqual({ outcome: 'failed', messageSendResult: 'Unknown error', ack: 0, id: '', t: 0 })
  }
})

it('a message that the content script did not hand over has failed', async () => {
  page = method => method === 'openChat'
  expect(await send({ contactIds: contacts.slice(0, 1) })).toMatchObject({ status: 'completed', failedCount: 1 })
  expect((await results())[0]).toContain('Failed to send text message')
})

it.each([null, false])('sends exactly once when openChatBottom returns %s', async opened => {
  const openChatBottom = vi.fn().mockResolvedValue(opened)
  const sendTextMessage = vi.fn().mockResolvedValue({ id: 'sent', sendMsgResult: { messageSendResult: 'OK' } })
  ;(window as any).WPP = { chat: { openChatBottom, sendTextMessage } }
  const service = WAProService.getInstance()
  page = (method, [id, text]) => method === 'openChat' ? service.openChat(id) : service.sendMessage(id, text)
  expect(await send({ contactIds: contacts.slice(0, 1) })).toMatchObject({ successCount: 1, failedCount: 0 })
  expect(asked).toEqual(['openChat', 'sendMessage'])
  expect(openChatBottom).toHaveBeenCalledExactlyOnceWith(contacts[0])
  expect(sendTextMessage).toHaveBeenCalledExactlyOnceWith(contacts[0], 'Hello', undefined)
})

it.each([
  ['WHATSAPP_NOT_ANSWERING', undefined, 3, 'campaignNoAnswer', 5],
  // Nothing waits any more.
  [undefined, undefined, 3, 'csvSendResult campaignUnconfirmed', 3],
  // Without a connection after two messages, WhatsApp still counts as not answering.
  ['WHATSAPP_NOT_ANSWERING', 2, 2, 'campaignNoAnswer', 5],
  ['DEVICE_OFFLINE', 0, 0, 'campaignOffline', 5],
])('a CSV file pauses with %s when the connection is lost after %s messages', async (failureReason, lostAfter, used, text, rows) => {
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => asked.filter(name => name === 'sendMessage').length !== lostAfter)
  page = called => called === 'openChat' ? true : undefined
  const alert = vi.fn()
  const request = async (contact: any, message: string, ...rest: any[]) => {
    await rest.at(-1)()
    return whatsappService.request('SEND_MESSAGE', { contactId: contact.id, message })
  }
  const hook = renderHook(() => useCsvOperations([], [], new Set(), vi.fn(), vi.fn(), 'personal', alert, vi.fn(), vi.fn(),
    (key: string) => key, request, null, { messageContent: '{message}' }))
  const file = new File(['phone,message' + '\n12025550101,A'.repeat(rows)], 'a.csv', { type: 'text/csv' })
  act(() => hook.result.current.handleCsvUpload({ target: { files: [file], value: '' } }))
  await waitFor(() => expect(hook.result.current.showCsvConfirm).toBe(true))
  await act(() => hook.result.current.confirmCsvSend())
  expect((await db.campaigns.toArray())[0]).toMatchObject(failureReason ? { status: 'paused', failureReason } : { status: 'completed' })
  expect(await results()).toEqual([...unconfirmed.slice(0, used), ...Array(rows - used).fill('pending')])
  expect(alert).toHaveBeenLastCalledWith(expect.objectContaining({ message: text }))
})

it('counts an openChat timeout as failed and never sends when the chat opens late', async () => {
  let finish!: () => void
  page = method => method === 'openChat' ? new Promise(resolve => { finish = () => resolve(true) }) : { messageSendResult: 'OK' }
  await send({ contactIds: contacts.slice(0, 1) })
  finish()
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(asked).toEqual(['openChat'])
  expect((await results())[0]).toContain('timed out')
})

it('pauses after three unanswered chat openings without sending and resumes only pending contacts', async () => {
  page = () => undefined
  const paused = await send()
  expect(paused).toMatchObject({ status: 'paused', failureReason: 'WHATSAPP_NOT_ANSWERING', failedCount: 3, successCount: 0 })
  const failures = Array(3).fill(expect.stringContaining("method 'openChat' timed out"))
  expect(await results()).toEqual([...failures, 'pending', 'pending'])
  expect(asked).toEqual(['openChat', 'openChat', 'openChat'])

  const sent: string[] = []
  page = (method, [id]) => {
    if (method === 'openChat') return true
    sent.push(id)
    return { messageSendResult: 'OK' }
  }
  const sender = Object.assign(createSendCampaignMessage(paused, 10), { makeDelay: async () => {} })
  expect(await sender.resume()).toMatchObject({ status: 'completed', successCount: 2, failedCount: 3 })
  expect(sent).toEqual(contacts.slice(3))
  expect(await results()).toEqual([...failures, 'success', 'success'])
})

it('counts unanswered chat openings and unconfirmed sends in the same streak', async () => {
  page = (method, [id]) => {
    if (method === 'openChat') return id === contacts[1] ? undefined : true
    return { outcome: 'unconfirmed', messageSendResult: 'Message send no result' }
  }
  expect(await send()).toMatchObject({ status: 'paused', failureReason: 'WHATSAPP_NOT_ANSWERING' })
  expect(asked).toEqual(['openChat', 'sendMessage', 'openChat', 'openChat', 'sendMessage'])
  expect(await results()).toEqual(['SEND_UNCONFIRMED', expect.stringContaining('timed out'), 'SEND_UNCONFIRMED', 'pending', 'pending'])
})

it('an answered opening error resets the streak even if its text mentions a timeout', async () => {
  page = (method, [id]) => {
    if (method === 'openChat' && id === contacts[2]) throw new Error('Request timed out')
    return undefined
  }
  expect(await send()).toMatchObject({ status: 'completed', failedCount: 5 })
  expect((await results())[2]).toBe('Request timed out')
  expect(asked).toEqual(Array(5).fill('openChat'))
})

it('keeps a lookup failure in campaign history as its original text', async () => {
  const reason = 'The account LID is unavailable'
  ;(window as any).WPP = { chat: { sendTextMessage: vi.fn().mockRejectedValue(Object.assign(new Error(reason), { code: 'send_lookup_failed' })) } }
  page = (method, [id, text]) => method === 'openChat' ? true : WAProService.getInstance().sendMessage(id, text)
  await send({ contactIds: contacts.slice(0, 1) })
  expect(await results()).toEqual([reason])
})
