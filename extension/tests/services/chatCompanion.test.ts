import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatCompanionService } from '../../src/services/chatCompanion'
import { authService } from '../../src/services/authService'
import { setCover } from '../../src/services/access'
import { COMPANION_DRAFTS_KEY } from '../../src/services/companionDrafts'
import { planSettingsSync } from '../../src/services/sync/settingsSyncManager'
import { contactService } from '../../src/services/contactService'
import { getDataProvider } from '../../src/services/dataProvider'
import { dbUtils, getCurrentDatabase, initializeDatabase } from '../../src/utils/database'

const ANA = '6581110001@c.us'
const BEN = '6581110002@c.us'
const info = (id: string, name: string) => ({ id, name, phone: id.split('@')[0] }) as any

const contact = (id: string) => getCurrentDatabase().contacts.get(id) as Promise<any>
const tags = async (id: string) => (await contact(id))?.customData?.customTags

describe('chat companion in the panel', () => {
  let sent: Array<[string, any, unknown]>
  let mayOpen: boolean
  let mayEdit: boolean
  let mayFollowUp: Record<string, boolean>
  let getContact: ReturnType<typeof vi.fn>
  let companion: ChatCompanionService
  const last = (type = 'COMPANION_DATA') => sent.filter(([name]) => name === type).at(-1)

  beforeEach(async () => {
    sent = []
    mayOpen = true
    mayEdit = true
    mayFollowUp = { todolist: true, 'todolist:create': true, 'todolist:update': true }
    getContact = vi.fn(async (id: string) => info(id, 'New person'))
    companion = new ChatCompanionService({
      send: (type, payload, requestId) => sent.push([type, payload, requestId]),
      getContact: getContact as any,
      may: right => (right === 'contacts' ? mayOpen : right === 'contacts:update' ? mayOpen && mayEdit : !!mayFollowUp[right]),
    })
    await initializeDatabase('companion-test')
    await getCurrentDatabase().contacts.clear()
    await getCurrentDatabase().customTags.clear()
    await getCurrentDatabase().settings.delete(COMPANION_DRAFTS_KEY)
    await getCurrentDatabase().todos.clear()
    await dbUtils.addContact({ id: ANA, contactInfo: info(ANA, 'Ana'), customData: { customTags: ['VIP'], notes: 'likes blue' } } as any)
    await dbUtils.addContact({ id: BEN, contactInfo: info(BEN, 'Ben'), customData: { customTags: [], notes: '' } } as any)
    await dbUtils.addCustomTag({ name: 'VIP', color: '#FF0000' } as any)
  })
  afterEach(() => {
    setCover(null)
    companion.close()
    vi.restoreAllMocks()
  })

  it('says that somebody is blocked, but not to the closed companion', async () => {
    await getCurrentDatabase().contacts.update(ANA, { contactInfo: { ...info(ANA, 'Ana'), isContactBlocked: true } } as any)
    const answers: any[] = []
    for (const [id, tagsOnly] of [[ANA, false], [ANA, true], [BEN, false]] as const) {
      sent = []
      companion.open(id, 'r1', tagsOnly)
      await vi.waitFor(() => expect(last()).toBeDefined())
      answers.push(last()![1].blocked)
    }
    expect(answers).toEqual([true, undefined, undefined])
  })

  it('says which plugins are switched on, again after a change, also to the closed companion', async () => {
    await getCurrentDatabase().plugins.clear()
    await getCurrentDatabase().plugins.bulkPut([{ id: 'crm', enabled: true }, { id: 'shop', enabled: false }] as any)
    companion.open(ANA, 'r1', true)
    await vi.waitFor(() => expect(last()![1].pluginIds).toEqual(['crm']))
    await getCurrentDatabase().plugins.update('crm', { enabled: false })
    await vi.waitFor(() => expect(last()![1].pluginIds).toEqual([]))
    await getCurrentDatabase().plugins.clear()
  })

  it('answers with the contact, the colours and all tags', async () => {
    companion.open(ANA, 'r1')
    await vi.waitFor(() => expect(last()).toBeDefined())
    const [, payload, requestId] = last()!
    expect(requestId).toBe('r1')
    expect(payload).toMatchObject({
      success: true, contactId: ANA, name: 'Ana', phone: '6581110001', notes: 'likes blue',
      tags: [{ name: 'VIP', color: '#FF0000' }],
    })
    expect(payload.knownTags.map((tag: any) => tag.name)).toEqual(['VIP'])
  })

  it('tells about a change made elsewhere, and only about the open chat', async () => {
    companion.open(ANA, 'r1')
    await vi.waitFor(() => expect(last()).toBeDefined())
    await contactService.updateCustomData(ANA, { notes: 'changed in the contact page' })
    await vi.waitFor(() => expect(last()![1].notes).toBe('changed in the contact page'))

    companion.open(BEN, 'r2')
    await vi.waitFor(() => expect(last()![1].contactId).toBe(BEN))
    const count = sent.length
    await contactService.updateCustomData(ANA, { notes: 'again' })
    // What does not concern the companion is not sent either.
    await contactService.updateCustomData(BEN, { lastMessageTimestamp: 5 })
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(sent).toHaveLength(count)
  })

  it('saves only the note and leaves everything else', async () => {
    await companion.save({ contactId: ANA, notes: ' new note\n' }, 's1')
    expect(last('COMPANION_SAVED')).toEqual(['COMPANION_SAVED', { success: true }, 's1'])
    expect((await contact(ANA)).customData).toMatchObject({ notes: 'new note', customTags: ['VIP'] })
  })

  it('does not lose a tag when several are changed at once', async () => {
    await Promise.all([
      companion.save({ contactId: ANA, addTags: ['A'] }, 1),
      companion.save({ contactId: ANA, addTags: ['B', 'VIP'] }, 2),
      companion.save({ contactId: ANA, removeTag: 'VIP' }, 3),
    ])
    expect(await tags(ANA)).toEqual(['A', 'B'])
    await vi.waitFor(async () => expect((await dbUtils.getCustomTags()).map((tag: any) => tag.name).sort()).toEqual(['A', 'B', 'VIP']))
  })

  it('answers when the change is stored here, without waiting for the cloud', async () => {
    const provider = getDataProvider().contacts
    const update = provider.update.bind(provider)
    vi.spyOn(provider, 'update').mockImplementation(async (...args: any[]) => {
      await (update as any)(...args)
      await new Promise(() => undefined)
    })
    await companion.save({ contactId: ANA, notes: 'slow cloud' }, 1)
    await companion.save({ contactId: ANA, addTags: ['next'] }, 2)
    expect(await tags(ANA)).toEqual(['VIP', 'next'])
  })

  it('adds a contact that is not saved yet', async () => {
    const id = '6581110003@c.us'
    companion.open(id, 'r')
    await vi.waitFor(() => expect(last()![1]).toMatchObject({ success: true, name: '', tags: [], notes: '' }))
    await companion.save({ contactId: id, notes: 'first' }, 1)
    expect(await contact(id)).toMatchObject({ contactInfo: { name: 'New person' }, customData: { notes: 'first' } })
    await vi.waitFor(() => expect(last()![1]).toMatchObject({ name: 'New person', notes: 'first' }))
  })

  it('refuses without the right to edit, and says when saving failed', async () => {
    mayEdit = false
    await companion.save({ contactId: ANA, notes: 'no' }, 1)
    expect(last('COMPANION_SAVED')![1]).toMatchObject({ success: false, code: 'NO_PERMISSION' })
    expect((await contact(ANA)).customData.notes).toBe('likes blue')

    mayEdit = true
    vi.spyOn(getDataProvider().contacts, 'update').mockRejectedValueOnce(new Error('disk full'))
    await companion.save({ contactId: ANA, notes: 'fails' }, 2)
    expect(last('COMPANION_SAVED')).toEqual(['COMPANION_SAVED', { success: false, error: 'disk full' }, 2])
    // The next one works again.
    await companion.save({ contactId: ANA, notes: 'works' }, 3)
    expect(last('COMPANION_SAVED')![1]).toEqual({ success: true })
  })

  it('tells and saves nothing while the panel is covered', async () => {
    companion.open(ANA, 'r1')
    await vi.waitFor(() => expect(last()).toBeDefined())
    const count = sent.length
    // The first one waits for WhatsApp when the panel is covered, the second one for the first.
    let answer!: (contact: any) => void
    getContact.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
    const saves = [
      companion.save({ contactId: '6581110004@c.us', notes: 'late' }, 1),
      companion.save({ contactId: ANA, notes: 'later' }, 2),
    ]
    await vi.waitFor(() => expect(getContact).toHaveBeenCalled())
    setCover('SEAT_DISABLED')
    answer(info('6581110004@c.us', 'Late'))
    await Promise.all(saves)
    expect(sent.slice(count).map(([type, payload]) => [type, payload.success])).toEqual([['COMPANION_SAVED', false], ['COMPANION_SAVED', false]])
    expect(await contact('6581110004@c.us')).toBeUndefined()
    await contactService.updateCustomData(ANA, { notes: 'by the sync' })
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(last()![1].notes).toBe('likes blue')
  })

  it('gives the collapsed companion only the tags and the next time', async () => {
    await getCurrentDatabase().todos.clear()
    await dbUtils.addTodo({ id: 'next', title: 'Call', completed: false, contactIds: [ANA], dueDate: new Date(1000) } as any)
    companion.open(ANA, 'r1', true)
    await vi.waitFor(() => expect(last()).toBeDefined())
    expect(last()![1]).toMatchObject({ tags: [{ name: 'VIP' }], name: '', phone: '', notes: '', knownTags: [], followUps: [{ id: 'next', title: '', due: 1000 }] })
    await getCurrentDatabase().todos.clear()
  })

  it('has no name or number for what is only an ID', async () => {
    const lid = '99887766@lid'
    await dbUtils.addContact({ id: lid, contactInfo: { id: lid }, customData: {} } as any)
    companion.open(lid, 'r1')
    await vi.waitFor(() => expect(last()).toBeDefined())
    expect(last()![1]).toMatchObject({ name: '', phone: '' })
  })

  it('ends when the right to open contacts ends', async () => {
    companion.open(ANA, 'r1')
    await vi.waitFor(() => expect(last()).toBeDefined())
    mayOpen = false
    window.dispatchEvent(new CustomEvent('auth:permissions-updated'))
    expect(last()).toEqual(['COMPANION_DATA', { success: false, code: 'NO_ACCESS' }, 'r1'])
    companion.open(ANA, 'r2')
    expect(last()).toEqual(['COMPANION_DATA', { success: false, code: 'NO_ACCESS' }, 'r2'])
  })

  it('starts again in a new session and refuses changes of the one before', async () => {
    companion.open(ANA, 'r1')
    await vi.waitFor(() => expect(last()).toBeDefined())
    const { session } = last()![1]
    await companion.save({ contactId: ANA, notes: 'same session', session }, 1)
    expect(last('COMPANION_SAVED')![1]).toEqual({ success: true })

    const state = authService.getState()
    vi.spyOn(authService, 'getState').mockReturnValue({ ...state, userId: 77 } as any)
    window.dispatchEvent(new CustomEvent('auth:session-changed'))
    expect(last()).toEqual(['COMPANION_DATA', { success: false, code: 'OTHER_SESSION' }, 'r1'])
    await companion.save({ contactId: ANA, notes: 'typed before', addTags: ['before'], session }, 2)
    expect(last('COMPANION_SAVED')![1]).toMatchObject({ success: false, code: 'OTHER_SESSION' })
    expect((await contact(ANA)).customData).toMatchObject({ notes: 'same session', customTags: ['VIP'] })

    companion.open(ANA, 'r2')
    await vi.waitFor(() => expect(last()![1].success).toBe(true))
    expect(last()![1].session).not.toBe(session)
    // Also when a change of the contact is noticed before the new session.
    vi.mocked(authService.getState).mockReturnValue(state)
    await contactService.updateCustomData(ANA, { notes: 'x' })
    await vi.waitFor(() => expect(last()).toEqual(['COMPANION_DATA', { success: false, code: 'OTHER_SESSION' }, 'r2']))
    companion.open(ANA, 'r3')
    await vi.waitFor(() => expect(last()![2]).toBe('r3'))
    expect(last()![1].session).toBe(session)
  })

  it.each([undefined, 'own'])('does not go on with a change when the session ends in the middle of it (%s)', async given => {
    const id = '6581110008@c.us'
    companion.open(ANA, 'r')
    await vi.waitFor(() => expect(last()).toBeDefined())
    const session = given && last()![1].session
    const state = authService.getState()
    const provider = getDataProvider().contacts
    const create = provider.create.bind(provider)
    const update = vi.spyOn(provider, 'update')
    vi.spyOn(provider, 'create').mockImplementation(async (contact: any) => {
      vi.spyOn(authService, 'getState').mockReturnValue({ ...state, userId: 78 } as any)
      return create(contact)
    })
    await companion.save({ contactId: id, notes: 'x', addTags: ['x'], session }, 1)
    expect(last('COMPANION_SAVED')![1]).toMatchObject({ success: false, code: 'OTHER_SESSION' })
    expect(update).not.toHaveBeenCalled()
    expect((await dbUtils.getCustomTags()).map((tag: any) => tag.name)).toEqual(['VIP'])
  })

  it.each([['notes', 'OTHER_SESSION'], ['customTags', undefined]])('writes nothing more when the session ends while the %s are saved', async (field, code) => {
    const provider = getDataProvider().contacts
    const update = provider.update.bind(provider)
    const state = authService.getState()
    vi.spyOn(provider, 'update').mockImplementation(async (id: string, change: any, ...rest: any[]) => {
      const done = await (update as any)(id, change, ...rest)
      if (field in change) vi.spyOn(authService, 'getState').mockReturnValue({ ...state, userId: 79 } as any)
      return done
    })
    await companion.save({ contactId: ANA, notes: 'x', addTags: ['x'] }, 1)
    expect(last('COMPANION_SAVED')![1].code).toBe(code)
    await new Promise(resolve => setTimeout(resolve, 60))
    expect((await dbUtils.getCustomTags()).map((tag: any) => tag.name)).toEqual(['VIP'])
    if (code) expect(await tags(ANA)).toEqual(['VIP'])
  })

  it('does not add a contact again that is deleted when the session ends', async () => {
    const { contacts } = getCurrentDatabase()
    const get = contacts.get.bind(contacts)
    const state = authService.getState()
    let reads = 0
    vi.spyOn(contacts, 'get').mockImplementation((async (id: string) => {
      if (++reads === 1) return get(id)
      if (reads === 2) {
        await contacts.delete(id)
        vi.spyOn(authService, 'getState').mockReturnValue({ ...state, userId: 80 } as any)
      }
      return get(id)
    }) as any)
    const create = vi.spyOn(getDataProvider().contacts, 'create')
    await companion.save({ contactId: ANA, notes: 'x' }, 1)
    expect(last('COMPANION_SAVED')![1]).toMatchObject({ success: false, code: 'OTHER_SESSION' })
    expect(create).not.toHaveBeenCalled()
  })

  it('saves to a new contact without waiting until the cloud has it', async () => {
    const id = '6581110007@c.us'
    const provider = getDataProvider().contacts
    const create = provider.create.bind(provider)
    vi.spyOn(provider, 'create').mockImplementation(async (contact: any) => {
      await create(contact)
      return new Promise(() => undefined)
    })
    await companion.save({ contactId: id, notes: 'x' }, 1)
    await companion.save({ contactId: ANA, notes: 'y' }, 2)
    expect([(await contact(id)).customData.notes, (await contact(ANA)).customData.notes]).toEqual(['x', 'y'])
  })

  it('asks before a second try replaces a newer note', async () => {
    await companion.save({ contactId: ANA, notes: 'mine', ifNotes: ['older'] }, 1)
    expect(last('COMPANION_SAVED')![1]).toMatchObject({ success: false, code: 'NOTE_CHANGED' })
    companion.open(ANA, 'r')
    await vi.waitFor(() => expect(last()![1]).toMatchObject({ notes: 'likes blue', leftNote: 'mine' }))
    await companion.save({ contactId: ANA, notes: 'mine', ifNotes: ['likes blue'] }, 2)
    expect((await contact(ANA)).customData.notes).toBe('mine')
    await getCurrentDatabase().settings.delete(COMPANION_DRAFTS_KEY)
  })

  describe('what was typed when the window closed', () => {
    const drafts = async () => (await getCurrentDatabase().settings.get(COMPANION_DRAFTS_KEY))?.value as any
    const note = async (id = ANA) => (await contact(id)).customData.notes
    const start = () => {
      companion.close()
      companion = new ChatCompanionService({
        send: (type, payload, requestId) => sent.push([type, payload, requestId]), getContact: getContact as any, may: right => (right === 'contacts' ? mayOpen : mayEdit),
      })
      sent = []
      companion.open(BEN, 'new')
    }
    const settled = () => new Promise(resolve => setTimeout(resolve, 80))
    const signIn = (userId: number) => vi.spyOn(authService, 'getState').mockReturnValue({ ...authService.getState(), userId } as any)

    const shown = async (id = ANA) => {
      companion.open(id, 'shown')
      await vi.waitFor(() => expect(last()![2]).toBe('shown'))
      await settled()
      return last()![1].leftNote
    }

    it('is shown at the next start and never saved by itself', async () => {
      await companion.draft({ contactId: ANA, text: 'likes blue and red ' })
      start()
      expect(await shown()).toBe('likes blue and red ')
      start()
      expect(await shown()).toBe('likes blue and red ')
      expect(await note()).toBe('likes blue')
      companion.open(ANA, 'tags', true)
      await vi.waitFor(() => expect(last()![2]).toBe('tags'))
      expect(JSON.stringify(last())).not.toContain('red')
      companion.open(ANA, 'r')
      await companion.draft({ contactId: ANA, left: true })
      await vi.waitFor(() => expect(last()![1]).toMatchObject({ notes: 'likes blue', leftNote: undefined }))
      expect(await drafts()).toBeUndefined()
    })

    it('does not replace a newer note that comes with the first sync', async () => {
      await companion.draft({ contactId: ANA, text: 'mine' })
      start()
      expect(await shown()).toBe('mine')
      await getCurrentDatabase().contacts.update(ANA, { 'customData.notes': 'from the phone' } as any)
      await vi.waitFor(() => expect(last()![1]).toMatchObject({ notes: 'from the phone', leftNote: 'mine' }))
      await settled()
      expect(await note()).toBe('from the phone')
      await getCurrentDatabase().contacts.update(ANA, { 'customData.notes': 'mine' } as any)
      await vi.waitFor(() => expect(last()![1]).toMatchObject({ notes: 'mine', leftNote: undefined }))
      // It does not come back when the note changes again.
      await vi.waitFor(async () => expect(await drafts()).toBeUndefined())
    })

    it('stays in the box when it can be kept nowhere else', async () => {
      const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError') })
      await companion.save({ contactId: ANA, notes: 'mine', ifNotes: ['older'] }, 1)
      expect(put).toHaveBeenCalled()
      expect(last('COMPANION_SAVED')![1]).toMatchObject({ success: false })
      expect(last('COMPANION_SAVED')![1].code).toBeUndefined()
      put.mockRestore()
      await companion.save({ contactId: ANA, notes: 'mine', ifNotes: ['older'] }, 2)
      expect(last('COMPANION_SAVED')![1].code).toBe('NOTE_CHANGED')
    })

    it('is gone when it is stored already, and an empty one is not kept', async () => {
      await companion.draft({ contactId: ANA, text: 'likes blue ' })
      await companion.draft({ contactId: BEN, text: ' ' })
      start()
      await vi.waitFor(async () => expect(await drafts()).toBeUndefined())
      await companion.draft({ contactId: ANA, text: ' ' })
      start()
      await vi.waitFor(async () => expect(await drafts()).toBeUndefined())
    })

    it('is forgotten after a normal save, but not what was typed since', async () => {
      await companion.draft({ contactId: ANA, text: 'one' })
      await companion.save({ contactId: ANA, notes: 'one' }, 1)
      await vi.waitFor(async () => expect(await drafts()).toBeUndefined())
      await companion.draft({ contactId: ANA, text: 'one two' })
      await companion.save({ contactId: ANA, notes: 'one' }, 2)
      await settled()
      expect(await drafts()).toEqual({ typing: { [ANA]: 'one two' }, left: {} })
    })

    it('is not replaced by what is typed right after the start', async () => {
      await companion.draft({ contactId: ANA, text: 'old' })
      start()
      await companion.draft({ contactId: ANA, text: 'new' })
      expect(await shown()).toBe('old')
      start()
      expect(await shown()).toBe('old\nnew')
      // More of the same is not kept twice.
      await companion.draft({ contactId: ANA, text: 'old\nnew and more' })
      start()
      expect(await shown()).toBe('old\nnew and more')
      await companion.draft({ contactId: ANA, text: 'new and more' })
      start()
      expect(await shown()).toBe('old\nnew and more')
    })

    it('is not taken for another note that has the same letters', async () => {
      await companion.draft({ contactId: ANA, text: 'not interested' })
      start()
      expect(await shown()).toBe('not interested')
      await companion.draft({ contactId: ANA, text: 'no' })
      start()
      expect(await shown()).toBe('not interested\nno')
      await companion.draft({ contactId: ANA, text: 'interested' })
      start()
      expect(await shown()).toBe('not interested\nno\ninterested')
      // A line that is there already.
      await companion.draft({ contactId: ANA, text: 'no ' })
      start()
      expect(await shown()).toBe('not interested\nno\ninterested')
    })

    it('keeps both when the new one only begins with the same letters', async () => {
      const left = async (text: string) => {
        await companion.draft({ contactId: ANA, text })
        start()
        return shown()
      }
      expect(await left('no')).toBe('no')
      expect(await left('not interested')).toBe('no\nnot interested')
      expect(await left('  call again')).toBe('no\nnot interested\n  call again')
      expect(await left('  call again')).toBe('no\nnot interested\n  call again')
      // Everything that was left is in it already.
      expect(await left('Monday\nno\nnot interested\ncall again')).toBe('Monday\nno\nnot interested\ncall again')
    })

    it('waits without the right to edit or to open the contacts', async () => {
      await companion.draft({ contactId: ANA, text: 'typ' })
      mayEdit = false
      await companion.draft({ contactId: ANA, text: 'typed' })
      await companion.save({ contactId: ANA, notes: 'typed' }, 1)
      expect(last('COMPANION_SAVED')![1].code).toBe('NO_PERMISSION')
      expect(await shown()).toBeUndefined()
      mayEdit = true
      expect(await shown()).toBe('typed')

      await companion.draft({ contactId: BEN, text: 'for Ben' })
      mayOpen = false
      companion.open(BEN, 'no')
      expect(last()![1].code).toBe('NO_ACCESS')
      mayOpen = true
      expect(await shown(BEN)).toBe('for Ben')
      expect(await note(BEN)).toBe('')
    })

    it('is shown after the panel was covered', async () => {
      start()
      await settled()
      await companion.draft({ contactId: ANA, text: 'mine' })
      expect(await shown()).toBeUndefined()
      setCover('SEAT_DISABLED')
      setCover(null)
      expect(await shown()).toBe('mine')
    })

    it('waits for its own session, also when that was open before', async () => {
      signIn(71)
      start()
      await settled()
      await companion.draft({ contactId: ANA, text: 'mine' })
      signIn(72)
      mayEdit = false
      expect(await shown()).toBeUndefined()
      expect(JSON.stringify(sent)).not.toContain('mine')
      mayEdit = true
      signIn(71)
      expect(await shown()).toBe('mine')
    })

    it('goes on only in the session it began in', async () => {
      signIn(73)
      const typed = companion.draft({ contactId: ANA, text: 'typed' })
      signIn(74)
      await typed
      expect(await drafts()).toBeUndefined()
      expect(await shown()).toBeUndefined()
    })

    it('stays on this device', () => {
      const draft = { key: COMPANION_DRAFTS_KEY, value: {}, updatedAt: new Date() } as any
      const plan = planSettingsSync([], [draft])
      expect(JSON.stringify(plan)).not.toContain(COMPANION_DRAFTS_KEY)
      expect(JSON.stringify(planSettingsSync([draft], []))).not.toContain(COMPANION_DRAFTS_KEY)
    })
  })

  describe('reminders', () => {
    const todos = () => getCurrentDatabase().todos.toArray()
    const add = (more: object) => dbUtils.addTodo({ title: 'Call', completed: false, contactIds: [ANA], ...more } as any)

    it('tells about the open to-dos of this customer, the next one first', async () => {
      await add({ id: 'none' })
      await add({ id: 'late', dueDate: new Date(2000) })
      await add({ id: 'soon', dueDate: new Date(1000), autoExecute: true })
      await add({ id: 'done', completed: true })
      await add({ id: 'other', contactIds: [BEN] })
      companion.open(ANA, 'r')
      await vi.waitFor(() => expect(last()).toBeDefined())
      expect(last()![1].followUps).toEqual([
        { id: 'soon', title: 'Call', due: 1000, automatic: true }, { id: 'late', title: 'Call', due: 2000 }, { id: 'none', title: 'Call' },
      ])
      await dbUtils.updateTodo('late', { completed: true } as any)
      await vi.waitFor(() => expect(last()![1].followUps).toHaveLength(2))
    })

    it('creates, changes, completes and opens again, and counts', async () => {
      const due = Date.now() + 60_000
      await companion.save({ contactId: ANA, followUp: { id: 'new', isNew: true, title: ' Ask ', due } }, 1)
      const [todo] = await todos()
      expect(todo).toMatchObject({ title: 'Ask', completed: false, contactIds: [ANA], dueDate: new Date(due) })
      await vi.waitFor(() => expect(last('TODO_BADGE_UPDATE')![1]).toEqual({ pendingCount: 1, overdueCount: 0 }))
      await companion.save({ contactId: ANA, followUp: { id: todo.id, due: due + 5 } }, 2)
      expect(await todos()).toMatchObject([{ title: 'Ask', dueDate: new Date(due + 5) }])
      await companion.save({ contactId: ANA, followUp: { id: todo.id, completed: true } }, 3)
      expect(await todos()).toMatchObject([{ completed: true, title: 'Ask', dueDate: new Date(due + 5) }])
      await vi.waitFor(() => expect(last('TODO_BADGE_UPDATE')![1].pendingCount).toBe(0))
      await companion.save({ contactId: ANA, followUp: { id: todo.id, completed: false } }, 4)
      expect(await todos()).toMatchObject([{ completed: false }])
      expect(sent.filter(([type]) => type === 'COMPANION_SAVED').every(([, answer]) => answer.success)).toBe(true)
    })

    it('neither tells nor saves without the right', async () => {
      await add({ id: 'one' })
      mayFollowUp = { 'todolist:create': true, 'todolist:update': true }
      companion.open(ANA, 'r')
      await vi.waitFor(() => expect(last()).toBeDefined())
      expect(last()![1].followUps).toBeUndefined()
      await companion.save({ contactId: ANA, followUp: { id: 'new', isNew: true, title: 'x', due: 5 } }, 1)
      await companion.save({ contactId: ANA, followUp: { id: 'one', completed: true } }, 2)
      expect(await todos()).toMatchObject([{ id: 'one', completed: false }])
      expect(last('TODO_BADGE_UPDATE')).toBeUndefined()
    })

    it('has a right for a new one and another for a change', async () => {
      await add({ id: 'one' })
      const create = () => companion.save({ contactId: ANA, followUp: { id: 'new', isNew: true, title: 'x', due: 5 } }, 1)
      const change = () => companion.save({ contactId: ANA, followUp: { id: 'one', title: 'y' } }, 2)
      mayFollowUp['todolist:create'] = false
      await create()
      expect(last('COMPANION_SAVED')![1].code).toBe('NO_PERMISSION')
      await change()
      expect(last('COMPANION_SAVED')![1].success).toBe(true)
      mayFollowUp = { todolist: true, 'todolist:create': true }
      await create()
      expect(last('COMPANION_SAVED')![1].success).toBe(true)
      await change()
      expect(last('COMPANION_SAVED')![1].code).toBe('NO_PERMISSION')
    })

    it.each([true, undefined])('asks for the right again before it writes (new: %s)', async isNew => {
      if (!isNew) await add({ id: 'one' })
      const get = vi.spyOn(getCurrentDatabase().todos, 'get').mockImplementationOnce((async () => {
        mayFollowUp = {}
        return isNew ? undefined : { id: 'one', title: 'Call', contactIds: [ANA] }
      }) as any)
      await companion.save({ contactId: ANA, followUp: { id: 'one', isNew, title: 'x', due: 5 } }, 1)
      expect(get).toHaveBeenCalled()
      expect(last('COMPANION_SAVED')![1].code).toBe('NO_PERMISSION')
      get.mockRestore()
      expect((await todos()).map(({ title }) => title)).toEqual(isNew ? [] : ['Call'])
    })

    it('saves a new one once, also when it is sent again', async () => {
      const followUp = { id: 'new', isNew: true, title: 'Ask', due: 5000 }
      await Promise.all([1, 2].map(id => companion.save({ contactId: ANA, followUp }, id)))
      await companion.save({ contactId: ANA, followUp: { ...followUp, title: 'Ask again' } }, 3)
      expect(await todos()).toMatchObject([{ id: 'new', title: 'Ask again' }])
      for (const title of ['Ask', 'Ask again']) {
        await companion.save({ contactId: BEN, followUp: { ...followUp, title } }, 4)
        expect(last('COMPANION_SAVED')![1].success).toBe(false)
      }
      mayFollowUp['todolist:update'] = false
      await companion.save({ contactId: ANA, followUp: { ...followUp, title: 'Ask again' } }, 5)
      expect(last('COMPANION_SAVED')![1].success).toBe(true)
      await companion.save({ contactId: ANA, followUp }, 6)
      expect(last('COMPANION_SAVED')![1].code).toBe('NO_PERMISSION')
      expect(await todos()).toMatchObject([{ title: 'Ask again', contactIds: [ANA] }])
    })

    it('does not change one that was completed elsewhere, and opens no automatic one again', async () => {
      await add({ id: 'done', completed: true, dueDate: new Date(1000) })
      await add({ id: 'auto', completed: true, autoExecute: true, dueDate: new Date(1000) })
      await add({ id: 'ran', completed: true, autoExecute: true, executed: true })
      const save = async (followUp: any) => {
        await companion.save({ contactId: ANA, followUp }, 1)
        return last('COMPANION_SAVED')![1].success
      }
      expect(await save({ id: 'done', due: 5000 })).toBe(false)
      expect(await save({ id: 'auto', completed: false })).toBe(false)
      expect(await save({ id: 'ran', completed: false })).toBe(true)
      expect((await todos()).map(({ id, completed }) => [id, completed])).toEqual([['auto', true], ['done', true], ['ran', false]])
      expect(await save({ id: 'done', completed: false })).toBe(true)
    })

    it.each(['right', 'cover'])('sends no number without the %s', async why => {
      // The tests before this one can still count.
      await new Promise(resolve => setTimeout(resolve, 50))
      sent = []
      if (why === 'cover') setCover('SEAT_DISABLED')
      else mayFollowUp = {}
      const badge = () => sent.filter(([type]) => type === 'TODO_BADGE_UPDATE')
      await (companion as any).updateBadge(true)
      expect(badge()).toHaveLength(0)
      setCover(null)
      mayFollowUp = { todolist: true }
      await (companion as any).updateBadge(true)
      expect(badge()).toHaveLength(1)
    })

    it('does not touch a to-do of somebody else and not the time of an automatic one', async () => {
      await add({ id: 'bens', contactIds: [BEN] })
      await add({ id: 'auto', autoExecute: true, dueDate: new Date(1000) })
      await companion.save({ contactId: ANA, followUp: { id: 'bens', completed: true } }, 1)
      expect(last('COMPANION_SAVED')![1].success).toBe(false)
      await companion.save({ contactId: ANA, followUp: { id: 'auto', due: 5000 } }, 2)
      expect(last('COMPANION_SAVED')![1].success).toBe(false)
      expect((await todos()).find(({ id }) => id === 'auto')!.dueDate).toEqual(new Date(1000))
      expect((await todos()).every(({ completed }) => !completed)).toBe(true)
    })

    it('counts a reminder that gets due by itself', async () => {
      const now = Date.now()
      await add({ id: 'one', dueDate: new Date(now + 20_000) })
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now })
      const timed = new ChatCompanionService({ send: (type, payload, id) => sent.push([type, payload, id]), getContact: getContact as any, may: () => true })
      timed.open(ANA, 'r')
      vi.advanceTimersByTime(30_000)
      await vi.waitFor(() => expect(last('TODO_BADGE_UPDATE')![1]).toEqual({ pendingCount: 1, overdueCount: 1 }))
      timed.close()
      vi.useRealTimers()
    })
  })

  it('sends the details that are filled in, of a group only the contract, and none while collapsed', async () => {
    const ced = new Date(2027, 0, 5)
    await contactService.updateCustomData(ANA, { email: 'ana@example.com', language: ' ', birthday: '1990-03-14', ced } as any)
    companion.open(ANA, 'r1')
    await vi.waitFor(() => expect(last()).toBeDefined())
    expect(last()![1].details).toEqual({ email: 'ana@example.com', birthday: '1990-03-14', contractEnd: ced.getTime() })
    companion.open(ANA, 'r2', true)
    await vi.waitFor(() => expect(last()![2]).toBe('r2'))
    expect(last()![1]).not.toHaveProperty('details')

    const group = '123@g.us'
    await getCurrentDatabase().contacts.put({ id: group, contactInfo: { id: group }, customData: { email: 'x@example.com', ced } } as any)
    companion.open(group, 'r3')
    await vi.waitFor(() => expect(last()![2]).toBe('r3'))
    expect(last()![1].details).toEqual({ contractEnd: ced.getTime() })
  })

  it('stops after it was closed', async () => {
    companion.open(ANA, 'r1')
    await vi.waitFor(() => expect(last()).toBeDefined())
    companion.close()
    const count = sent.length
    await contactService.updateCustomData(ANA, { notes: 'later' })
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(sent).toHaveLength(count)
  })
})
