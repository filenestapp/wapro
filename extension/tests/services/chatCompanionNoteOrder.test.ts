import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { liveQuery } from 'dexie'
import { apiClient } from '../../src/services/apiClient'
import { authService } from '../../src/services/authService'
import { billingService } from '../../src/services/billingService'
import { ChatCompanionService } from '../../src/services/chatCompanion'
import { hybridDataProvider } from '../../src/services/dataProviders/hybridProvider'
import { contactSyncManager } from '../../src/services/sync/contactSyncManager'
import { localDataProvider } from '../../src/services/dataProviders/localProvider'
import { db, getCurrentDatabase, initializeDatabase } from '../../src/utils/database'
import { DefaultCustomData } from '../../src/utils/functions'
import { ContactCloud } from './contactCloud'
vi.mock('../../src/services/sync/blockedContacts', () => ({ refreshBlockedContacts: async () => true }))
const id = '15550000011@c.us'
let cloud: ContactCloud
let hold: ((v?: unknown) => void) | undefined
let held = 0
beforeEach(async () => {
  cloud = new ContactCloud(); held = 0
  const state = authService.getState()
  vi.spyOn(authService, 'getState').mockImplementation(() => ({ ...state, userId: 1, isOnline: true, userAuth: { tenant: { id: 10 }, user: { id: 1, externalId: 'note-order' } } }) as any)
  vi.spyOn(authService, 'isAuthenticated').mockReturnValue(true)
  vi.spyOn(billingService, 'getSubscription').mockResolvedValue({} as any)
  hybridDataProvider.setOnlineStatus(true); hybridDataProvider.setSyncEnabled(true)
  await initializeDatabase('note-order', { skipDefaults: true })
  await db.settings.put({ key: 'cloudSyncEnabled', value: true } as any)
  vi.spyOn(apiClient, 'request').mockImplementation((async (path: string, options: any) => {
    // The first PATCH takes long.
    if (options?.method === 'PATCH' && held++ === 0) await new Promise(r => { hold = r })
    return cloud.request(path, options)
  }) as any)
})
afterEach(() => vi.restoreAllMocks())
it('keeps the newer note when the request of the older one arrives last', async () => {
  cloud.add(id, { ...DefaultCustomData(), notes: 'start' }, { version: 5 })
  await contactSyncManager.performSync()
  const answers: any[] = []
  const c = new ChatCompanionService({ send: (t, p) => answers.push([t, p]), getContact: async () => null, mayOpen: () => true, mayEdit: () => true })
  await c.save({ contactId: id, notes: 'one' }, 1)
  await c.save({ contactId: id, notes: 'one two' }, 2)
  expect(answers.map(a => a[1].success)).toEqual([true, true])
  await new Promise(r => setTimeout(r, 100))
  expect(held).toBe(1)
  hold!()
  await vi.waitFor(() => expect(cloud.contacts.get(id)!.customData.notes).toBe('one two'))
  await contactSyncManager.performSync()
  expect(cloud.contacts.get(id)!.customData.notes).toBe('one two')
  expect(((await getCurrentDatabase().contacts.get(id)) as any).customData.notes).toBe('one two')
})

it('sends two changes that are made at the same moment one after the other, also after a failed one', async () => {
  cloud.add(id, { ...DefaultCustomData(), notes: 'start' }, { version: 5 })
  await contactSyncManager.performSync()
  const request = vi.mocked(apiClient.request)
  let open = 0
  let most = 0
  request.mockImplementation((async (path: string, options: any) => {
    if (options?.method !== 'PATCH') return cloud.request(path, options)
    most = Math.max(most, open += 1)
    await new Promise(r => setTimeout(r, 20))
    open -= 1
    if (held++ === 0) throw new Error('no connection')
    return cloud.request(path, options)
  }) as any)
  await Promise.all(['a', 'b', 'c'].map(notes => hybridDataProvider.contacts.update(id, { notes })))
  await vi.waitFor(() => expect(cloud.contacts.get(id)!.customData.notes).toBe('c'))
  expect(most).toBe(1)
})

it('keeps the last of two quick changes of a contact that comes back to the cloud', async () => {
  cloud.add(id, { ...DefaultCustomData(), notes: 'start' }, { version: 5 })
  await contactSyncManager.performSync()
  cloud.remove(id)
  held = 1
  await Promise.all([
    hybridDataProvider.contacts.update(id, { notes: 'one' }),
    hybridDataProvider.contacts.update(id, { notes: 'one two' }),
  ])
  await vi.waitFor(() => expect(cloud.contacts.get(id)!.customData.notes).toBe('one two'))
  await contactSyncManager.performSync()
  expect(((await getCurrentDatabase().contacts.get(id)) as any).customData.notes).toBe('one two')
})

it('keeps another field that waits while the contact comes back to the cloud', async () => {
  cloud.add(id, { ...DefaultCustomData(), notes: 'start' }, { version: 5 })
  await contactSyncManager.performSync()
  cloud.remove(id)
  held = 1
  const seen: any[] = []
  const watching = liveQuery(() => getCurrentDatabase().contacts.get(id)).subscribe(contact => { seen.push((contact as any)?.customData.language) })
  await Promise.all([
    hybridDataProvider.contacts.update(id, { notes: 'one' }),
    hybridDataProvider.contacts.update(id, { language: 'pt' }),
  ])
  await vi.waitFor(() => expect(cloud.contacts.get(id)!.customData).toMatchObject({ notes: 'one', language: 'pt' }))
  watching.unsubscribe()
  // Never the empty one of the cloud in between.
  expect(seen.slice(seen.indexOf('pt')).every(language => language === 'pt')).toBe(true)
})

it('sends a new tag for the account it was made in', async () => {
  const state = authService.getState()
  const create = localDataProvider.customTags.create.bind(localDataProvider.customTags)
  vi.spyOn(localDataProvider.customTags, 'create').mockImplementation(async tag => {
    const created = await create(tag)
    vi.mocked(authService.getState).mockImplementation(() => ({ ...state, userId: 2, userAuth: { tenant: { id: 11 }, user: { id: 2, externalId: 'note-order' } } }) as any)
    return created
  })
  await hybridDataProvider.customTags.create({ name: 'new' })
  const [waiting] = await getCurrentDatabase().syncQueue.filter(item => item.entityType === 'customTag').toArray()
  expect(waiting.account).toBe('10:1')
  expect(vi.mocked(apiClient.request).mock.calls.filter(([, options]: any) => options?.method === 'POST')).toEqual([])
})
