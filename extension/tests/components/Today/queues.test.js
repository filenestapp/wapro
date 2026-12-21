import { describe, expect, it } from 'vitest'
import { recognize, suggestedDate } from '../../../content/utils/smartFollowUp'
import { todayQueues } from '../../../src/pages/Today/todayQueues'

const saturday = new Date(2026, 11, 19, 14)
const monday = new Date(2026, 11, 21, 10, 30)
const at = new Date(2026, 11, 17, 15).getTime()
const maria = { chatId: '201@lid', name: 'Maria', timestamp: at / 1000, kind: 'text', lastMessage: 'Escríbeme el lunes a las 10:30.' }
const ana = { chatId: '203@c.us', name: 'Ana', timestamp: at / 1000, kind: 'text', lastMessage: 'Não me envie mais mensagens.' }
const other = { chatId: '209@c.us', name: 'Other', timestamp: at / 1000, kind: 'text', lastMessage: 'Can you deliver?' }
const callback = { ...maria, id: 'callback', at, due: +monday, kind: 'callback', text: maria.lastMessage }
const promise = { chatId: '202@c.us', id: 'promise', kind: 'promise', at, due: +saturday }
const quote = { chatId: '204@c.us', id: 'quote', kind: 'quote', at, due: +saturday }
const task = { id: 'todo1', contactIds: [maria.chatId], messageId: callback.id, dueDate: monday }
const make = (patch={}) => todayQueues({
  now: saturday, waiting: [maria, ana, other], items: [promise, callback, quote],
  flags: {}, invalid: {}, todos: [], ...patch,
})

describe('Today follow-up routing', () => {
  it('separates callbacks and opt-outs even before a scan, using only the existing preview', () => {
    const q = make({ items: [] })
    expect(q.waiting).toEqual([other])
    expect(q.stopped).toEqual([ana])
    expect(q.upcoming).toHaveLength(1)
    expect(q.upcoming[0]).toMatchObject({ chatId: maria.chatId, preview: true })
    expect(q.count).toBe(1)
  })

  it('replays the Dev finding and promotes an appointment exactly once when due', () => {
    const q = make()
    expect(q.count).toBe(3)
    expect(q.upcoming).toEqual([callback])
    expect(q.active).toEqual([promise, quote])
    expect(make({ now: new Date(+monday - 1) }).count).toBe(3)
    const due = make({ now: monday })
    expect(due.upcoming).toHaveLength(0)
    expect(due.active).toContain(callback)
    expect(due.waiting).toEqual([other])
    expect(due.count).toBe(4)
  })

  it('keeps a matching reminder out of both other queues, including after reload', () => {
    const flags = { callback: { kind: 'callback', task: task.id, at } }
    for (const items of [[callback], []]) {
      const q = make({ items, flags, todos: [task], now: new Date(+monday - 1000) })
      expect(q.count).toBe(1)
      expect(q.upcoming).toHaveLength(1)
      const due = make({ items, flags, todos: [task], now: monday })
      expect(due.count).toBe(2)
      expect(due.todayTodos.map(t=>t.todo)).toEqual([task])
      expect(due.waiting).toEqual([other])
    }
  })

  it('uses the local day for date-only appointments and the exact time for scheduled ones', () => {
    const dayOnly = {...callback, text: 'Contact me next Monday', ...suggestedDate('Contact me next Monday',at)}
    const midnight = new Date(2026, 11, 21)
    expect(make({items:[dayOnly]}).nextCallback).toBe(+midnight)
    expect(make({items:[dayOnly], now:midnight}).active).toEqual([dayOnly])
    expect(make({items:[callback], now:midnight}).nextCallback).toBe(+monday)
  })

  it('suppresses a linked sales task when contact is paused without clearing service tasks', () => {
    const linked = {...task, contactIds:[ana.chatId], dueDate:saturday}
    const manual = {...linked, id:'manual', messageId:undefined}
    const flags = {callback:{kind:'callback',task:task.id,at}}
    const q = make({items:[],flags,todos:[linked,manual]})
    expect(q.todayTodos.map(r=>r.todo)).toEqual([manual])
    expect(q.count).toBe(2)
  })

  it.each(['请下周再联系我', 'Please contact me tomorrow at 4 pm my time', 'Llámame la próxima semana', 'Me chama na próxima semana', '请明天或后天再联系我', 'Call me today at 9 am London time.', 'Call me tomorrow at 4 pm London.', 'Llámame mañana a la una.', '明天晚上12点联系我'])('holds %s both before and after a scan', text => {
    const chat = {...maria, lastMessage:text}
    const pending = {...callback, due:undefined, text, revision:'rev1'}
    for (const items of [[], [pending]]) {
      const q = make({waiting:[chat], items})
      expect(q.count).toBe(0)
      expect(q.pendingTime).toHaveLength(1)
      expect(q.active).toEqual([])
      expect(q.upcoming).toEqual([])
      expect(q.waiting).toEqual([])
      expect(q.nextCallback).toBe(Infinity)
    }
  })

  it.each([
    ['请明天下午两点半再联系我',14,30],
    ['Me chama amanhã às 16h30.',16,30],
    ['Call me tomorrow at noon.',12,0],
  ])('does not count a preview or scan one minute early: %s',(text,hour,minute)=>{
    const chat = {...maria,lastMessage:text}
    const signal = recognize([{id:'a',mine:false,text,at}])
    const due = new Date(2026,11,18,hour,minute)
    for (const items of [[], [{...signal,chatId:maria.chatId}]]) {
      const input = {items,waiting:[chat]}
      const early = make({...input,now:new Date(+due-60000)})
      expect(early.count).toBe(0)
      expect(early.nextCallback).toBe(+due)
      expect(make({...input,now:due}).count).toBe(1)
    }
  })

  it.each([
    ['换个时间吧。','pendingTime'],
    ["Let's do it some other time.",'pendingTime'],
    ['Actually, tomorrow at 2pm London time.', 'pendingTime'],
    ['换到明天下午两点半吧。','upcoming'],
    ['换到明天下午两点半吧，到时聊报价。','upcoming'],
    ['Actually, move it to tomorrow at 5pm to discuss the quote.','upcoming'],
    ['改到明天下午三点左右聊报价。','pendingTime'],
    ['还是明天下午三点','upcoming'],
    ['那还是周一下午三点吧。','upcoming'],
    ['明天还是周一下午三点？','pendingTime'],
    ['我们还是周三上午十点联系。','upcoming'],
    ['报价改到周一下午三点聊吧。','pendingTime'],
    ['Can we reschedule the quote call to Monday at 5pm?','pendingTime'],
    ['Pode ser amanhã às 16h30?', 'upcoming'],
  ])('suspends an older callback when the waiting preview says %s', (text,queue)=>{
    const now=new Date(2026,11,18,10,30)
    const old={...callback,due:+now,text:'Call me tomorrow at 9am.'}
    const waiting=[{...maria,timestamp:at/1000+60,lastMessage:text}]
    const saved={...task,dueDate:now}
    const flags={callback:{kind:'callback',chatId:maria.chatId,task:task.id,at}}
    const manual={...saved,id:'manual',messageId:undefined}
    for(const inputs of [{items:[old]}, {items:[old],todos:[saved],flags}, {items:[],todos:[saved],flags}]) {
      const q=make({...inputs,waiting,now})
      expect(q.count).toBe(0)
      expect(q[queue]).toHaveLength(1)
      expect(q[queue][0]).toMatchObject({preview:true,text})
      expect(q.isVisible(old)).toBe(false)
      expect(q.holdFor(old)).toBe('confirmTime')
    }
    const unlinked=make({items:[],waiting,now,todos:[manual]})
    expect(unlinked.waiting).toEqual(waiting)
    expect(unlinked.todayTodos[0].todo).toBe(manual)
  })

  it('uses a newer scanned correction even when the preview still shows the original request',()=>{
    const waiting=[{...maria,lastMessage:'Call me tomorrow at 9am.'}]
    const update={...callback,id:'new',at:at+60000,text:'Actually, tomorrow at 5pm.',due:+new Date(2026,11,18,17)}
    const q=make({now:new Date(2026,11,18,10),items:[update],waiting})
    expect(q.count).toBe(0)
    expect(q.upcoming).toEqual([update])
    expect(q.waiting).toEqual([])
  })

  it('requires confirmation of a vague reschedule even when an older reminder is due', () => {
    const pending = {...callback, id:'new', due:undefined, text:'Call me next week', revision:'new-rev'}
    const flags = {callback:{kind:'callback',task:task.id,at}}
    const q = make({items:[pending],waiting:[],flags,todos:[{...task,dueDate:saturday}]})
    expect(q.count).toBe(0)
    expect(q.pendingTime).toEqual([pending])
    expect(q.taskFor(pending)).toEqual(expect.objectContaining({id:'todo1'}))
  })

  it('suspends a linked callback on a stale action check until revalidation',()=>{
    const flags={callback:{task:task.id,kind:'callback',chatId:maria.chatId,at}}
    const input={items:[callback],waiting:[],todos:[task],flags,now:monday}
    expect(make({...input,invalid:{[maria.chatId]:'stale'}}).count).toBe(0)
    expect(make(input).count).toBe(1)
  })

  it('does not revive a superseded saved time if a later reply invalidates the scan',()=>{
    const old={...task,dueDate:saturday}
    const replacement={...callback,id:'change',at:at+60000,text:'明天还是周一下午三点？',due:undefined}
    const flags={callback:{task:old.id,kind:'callback',chatId:maria.chatId,at}}
    const manual={...old,id:'other',messageId:undefined}
    const q=make({items:[replacement],waiting:[],todos:[old,manual],flags,invalid:{[maria.chatId]:'stale'}})
    expect(q.todayTodos.map(row=>row.todo)).toEqual([manual])
    expect(q.count).toBe(1)
  })

  it('keeps only the superseded task on hold after reload, with a single path to review',()=>{
    const held={...task,dueDate:saturday}
    const regular={...held,id:'manual',messageId:undefined}
    const flags={callback:{task:task.id,kind:'callback',chatId:maria.chatId,at,supersededAt:at+60000}}
    const input={waiting:[],items:[],todos:[held,regular],flags}
    const restored=make(input)
    expect(restored.count).toBe(1)
    expect(restored.todayTodos.map(row=>row.todo)).toEqual([regular])
    expect(restored.pendingTime).toHaveLength(1)
    expect(restored.pendingTime[0]).toMatchObject({chatId:maria.chatId,preview:true})
    expect(restored.holdFor(callback)).toBe('confirmTime')
    const update={...callback,id:'new',at:at+60000,text:'换个时间吧。',due:undefined}
    expect(make({...input,items:[update]}).pendingTime).toEqual([update])
    const preview={...maria,timestamp:update.at/1000,lastMessage:update.text}
    expect(make({...input,waiting:[preview]}).pendingTime).toHaveLength(1)
    expect(make({...input,items:[callback]}).active).toEqual([])
    expect(make({...input,todos:[{...held,completed:true}]}).pendingTime).toEqual([])
    expect(make({...input,todos:[]}).pendingTime).toEqual([])
    expect(make({...input,todos:[{...held,id:'other'}]}).count).toBe(1)
    expect(make({...input,todos:[{...held,contactIds:[other.chatId]}]}).count).toBe(1)
    expect(make({...input,flags:{}}).count).toBe(2)
    expect(make({...input,invalid:{[maria.chatId]:'blocked'}}).pendingTime).toEqual([])
  })

  it('counts a confirmed callback once at its time and requires reconfirmation after a change', () => {
    const pending = {...callback, due:undefined, revision:'v1', text:'Call me next week'}
    const flags = {callback:{task:task.id,kind:'callback',chatId:maria.chatId,revision:'v1',at}}
    const inputs = {items:[pending],waiting:[],flags,todos:[task]}
    const early = make(inputs)
    expect(early.count).toBe(0)
    expect(early.pendingTime).toEqual([])
    expect(early.upcoming).toHaveLength(1)
    expect(early.holdFor(pending)).toBe('upcoming')
    const due = make({...inputs,now:monday})
    expect(due.count).toBe(1)
    expect(due.todayTodos[0].todo).toBe(task)
    expect(due.holdFor(pending)).toBeNull()
    const changed = make({...inputs,now:monday,items:[{...pending,revision:'v2'}]})
    expect(changed.count).toBe(0)
    expect(changed.pendingTime).toHaveLength(1)
  })

  it('keeps a completed reminder out of both the preview and the next scan of the same message', () => {
    const pending = {...callback, text:'Call me next week', due:undefined, revision:'v1'}
    const flags = {callback:{task:task.id,kind:'callback',chatId:maria.chatId,revision:'v1',at}}
    const waiting = [{...maria,lastMessage:pending.text}]
    for (const items of [[], [pending]]) {
      const q = make({items,waiting,flags,now:monday,todos:[{...task,completed:true}]})
      expect(q.count).toBe(0)
      expect(q.pendingTime).toEqual([])
      expect(q.upcoming).toEqual([])
      expect(q.isVisible(pending)).toBe(false)
    }
  })

  it('keeps undated seller promises actionable and does not fast-track an invalid time', () => {
    const q = make({waiting:[],items:[{...promise,due:undefined},{...callback,due:NaN}]})
    expect(q.count).toBe(1)
    expect(q.pendingTime[0].id).toBe('callback')
  })

  it('does not hide a later and unrelated inbound question', () => {
    const update = {...maria, timestamp: maria.timestamp + 800, lastMessage: 'How much is delivery?'}
    expect(make({waiting:[update]}).waiting).toEqual([update])
  })

  it('respects a stored opt-out even if the preview changed and retains unrelated manual work', () => {
    const manual = {id:'manual',contactIds:[ana.chatId],dueDate:saturday,title:'Process refund'}
    const update = {...ana,lastMessage:'New message'}
    const q = make({flags:{['stop:'+ana.chatId]:{stopped:true}}, waiting:[update], items:[], todos:[manual]})
    expect(q.stopped).toEqual([update])
    expect(q.waiting).toHaveLength(0)
    expect(q.count).toBe(1)
    expect(make({waiting:[update]}).waiting).toEqual([update])
  })

  it('does not revive a dismissed callback from the waiting preview', () => {
    const q = make({flags:{callback:{status:'ignored',chatId:maria.chatId,at}},items:[]})
    expect(q.upcoming).toHaveLength(0)
    expect(q.waiting).toEqual([other])
  })
})
