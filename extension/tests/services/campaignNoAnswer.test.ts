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

it('a result that says nothing about the message leaves it unconfirmed', async () => {
  // What the real function in the page makes of it.
  const sent = [{ messageSendResult: 'ERROR_NETWORK' }, null, { messageSendResult: 'ERROR_UNKNOWN' }, { messageSendResult: 'OK' }, { messageSendResult: 'OK' }];
  (window as any).WPP = { chat: { sendTextMessage: async () => ({ id: 'm', ack: 0, sendMsgResult: sent.shift() }) } }
  page = (called, args) => called === 'openChat' ? true : WAProService.prototype.sendMessage.apply(
    { buildMessageSendResult: (WAProService.prototype as any).buildMessageSendResult } as any, args as any)
  expect(await send()).toMatchObject({ status: 'completed', successCount: 2, failedCount: 3 })
  expect(await results()).toEqual(['SEND_UNCONFIRMED', 'SEND_UNCONFIRMED', 'ERROR_UNKNOWN', 'success', 'success'])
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

it('uses the fallback for empty send errors', async () => {
  const sendTextMessage = vi.fn().mockRejectedValueOnce('').mockRejectedValueOnce(new Error())
  ;(window as any).WPP = { chat: { sendTextMessage } }
  const service = WAProService.getInstance()
  for (const id of contacts.slice(0, 2)) {
    expect(await service.sendMessage(id, 'Hello')).toEqual({ messageSendResult: 'Unknown error', ack: 0, id: '', t: 0 })
  }
})

it('a message that the content script did not hand over has failed', async () => {
  page = () => false
  expect(await send({ contactIds: contacts.slice(0, 1) })).toMatchObject({ status: 'completed', failedCount: 1 })
  expect((await results())[0]).toContain('Failed to send text message')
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
