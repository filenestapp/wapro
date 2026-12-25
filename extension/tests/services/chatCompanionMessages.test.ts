import { afterEach, expect, it, vi } from 'vitest'
import { setCover } from '../../src/services/access'
import { COMPANION_DRAFTS_KEY } from '../../src/services/companionDrafts'
import { authService } from '../../src/services/authService'
import * as bridge from '../../src/utils/desktopPanelBridge'
import { whatsappService } from '../../src/services/whatsapp'
import { db, initializeDatabase } from '../../src/utils/database'

afterEach(() => {
  setCover(null)
  vi.restoreAllMocks()
})

it.each([
  ['no page is known', { roleUnavailable: true, pages: {}, operations: {} }],
  ['contacts page off', { pages: { contacts: false }, operations: {} }],
  ['contacts page off, may edit', { pages: { contacts: false }, operations: { 'contacts:update': true } }],
])('companion follows the contacts page: %s', async (_name, lastPermissions) => {
  await initializeDatabase('role', { skipDefaults: true })
  const id = '6581@c.us'
  await db.contacts.put({ id, contactInfo: { id, name: 'Ana', phone: '6581' }, customData: { notes: 'internal', customTags: [] } } as any)
  const out: any[] = []
  vi.spyOn(bridge, 'postMessageToHost').mockImplementation((message: any) => { out.push(message) })
  const state = authService.getState()
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, lastPermissions }) as any)
  const say = (type: string, payload: any, requestId: string) =>
    whatsappService.handleMessage(new MessageEvent('message', { source: window, data: { type, payload, requestId } }))
  await say('COMPANION_OPEN', { contactId: id }, 'a')
  await new Promise(resolve => setTimeout(resolve, 200))
  await say('COMPANION_SAVE', { contactId: id, notes: 'changed' }, 'b')
  await vi.waitFor(() => expect(out.some(message => message.type === 'COMPANION_SAVED')).toBe(true))
  expect(JSON.stringify(out.filter(message => message.type === 'COMPANION_DATA'))).not.toMatch(/internal|Ana|6581/)
  expect(out.find(message => message.type === 'COMPANION_SAVED').payload.success).toBe(false)
  expect(((await db.contacts.get(id)) as any).customData.notes).toBe('internal')
})

it('passes the messages of the page on and says why it is covered', async () => {
  await initializeDatabase('companion-messages', { skipDefaults: true })
  const id = '6582@c.us'
  await db.contacts.put({ id, contactInfo: { id, name: 'Ben', phone: '6582' }, customData: { notes: 'before', customTags: ['A'] } } as any)
  const out: any[] = []
  vi.spyOn(bridge, 'postMessageToHost').mockImplementation((message: any) => { out.push(message) })
  const say = (type: string, payload: any, requestId: string, response?: string) =>
    whatsappService.handleMessage(new MessageEvent('message', { source: window, data: { type, payload, requestId, response } }))
  const answer = (requestId: string) => out.filter(message => message.requestId === requestId).at(-1)?.payload

  await say('COMPANION_OPEN', { contactId: id, tagsOnly: true }, 'a')
  await vi.waitFor(() => expect(answer('a')).toMatchObject({ success: true, notes: '', tags: [{ name: 'A' }] }))
  await say('COMPANION_OPEN', { contactId: id }, 'b')
  await vi.waitFor(() => expect(answer('b')).toMatchObject({ name: 'Ben', notes: 'before' }))
  await say('COMPANION_DRAFT', { contactId: id, text: 'aft' }, 'c0')
  expect(JSON.stringify(await db.settings.get(COMPANION_DRAFTS_KEY))).toContain('aft')
  await say('COMPANION_SAVE', { contactId: id, notes: 'after' }, 'c')
  expect(answer('c')).toEqual({ success: true })
  await vi.waitFor(() => expect(answer('b').notes).toBe('after'))
  await say('COMPANION_CLOSE', undefined, 'd')
  const count = out.length
  await db.contacts.update(id, { 'customData.notes': 'later' } as any)
  await new Promise(resolve => setTimeout(resolve, 60))
  expect(out).toHaveLength(count)

  setCover('SEAT_DISABLED')
  await say('COMPANION_OPEN', { contactId: id }, 'e', 'COMPANION_DATA')
  expect(answer('e')).toMatchObject({ success: false, code: 'NUMBER_NOT_CONFIRMED', reason: 'SEAT_DISABLED' })
})
