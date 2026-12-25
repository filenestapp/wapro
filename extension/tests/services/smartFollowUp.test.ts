import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest'
import { account, draftReply, saveReminder, readChat, insertDraft, type FollowUp } from '../../src/services/smartFollowUp'
import { apiClient } from '../../src/services/apiClient'
import whatsapp from '../../src/services/whatsapp'
import { todoService } from '../../src/services/todoService'
import { suggestedDate } from '../../content/utils/smartFollowUp'
import { webcrypto } from 'node:crypto'

const env = vi.hoisted(()=>({ generation:1, create:true, update:true, ai:true, chat:'1@c.us' }))
vi.mock('../../src/utils/database', () => ({ getCurrentDatabase: () => env }))
vi.mock('../../src/services/accountDatabase', () => ({ isDatabaseOf: () => true }))
vi.mock('../../src/services/apiClient',()=>({apiClient:{request:vi.fn()}}))
vi.mock('../../src/services/whatsapp',()=>({default:{
  getConnectionInfo:()=>({ready:true,user:{id:env.chat}}),sendToContent:vi.fn()
}}))
vi.mock('../../src/services/authService',()=>({authService:{
  getSessionGeneration:()=>env.generation,
  getState:()=>({userId:7,userAuth:{tenant:{id:12}},lastPermissions:{operations:{'todolist:create':env.create,'todolist:update':env.update,smartReply:env.ai}}})
}}))
vi.mock('../../src/services/todoService',()=>({todoService:{list:vi.fn(),create:vi.fn(),update:vi.fn()}}))
vi.mock('../../src/utils/desktopPanelBridge',()=>({isDesktopPanelRuntime:()=>true}))

const item:FollowUp={chatId:'2@c.us',id:'a',name:'Test',kind:'promise',at:12345,mine:true,text:'I will send the quote',revision:'version',exact:false}
const result={status:'found',item}
function response(requestId:unknown,payload:unknown){
  window.dispatchEvent(new MessageEvent('message',{source:window,origin:window.location.origin,data:{
    type:'SMART_FOLLOW_UP_RESULT',requestId,payload
  }}))
}

beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto)
  Object.assign(env,{generation:1,create:true,update:true,ai:true,chat:'1@c.us'})
  vi.resetAllMocks()
  vi.mocked(whatsapp.sendToContent).mockImplementation((_,payload,id)=>response(id,payload.op==='insert'?true:result))
  vi.mocked(todoService.list).mockResolvedValue([])
})
afterEach(()=>vi.unstubAllGlobals())

describe('follow-up actions',()=>{
  it('local inspection has no AI or task side effects',async()=>{
    expect(await readChat(account(),item.chatId)).toEqual(result)
    expect(apiClient.request).not.toHaveBeenCalled()
    expect(todoService.create).not.toHaveBeenCalled()
  })
  it('keeps one linked task across concurrent clicks and rescans',async()=>{
    const due=new Date()
    vi.mocked(todoService.create).mockResolvedValue({id:'new'} as any)
    const save=()=>saveReminder(account(),item,'Title',due)
    const first=save()
    await expect(save()).rejects.toThrow('busy')
    await expect(first).resolves.toBe('new')
    expect(todoService.create).toHaveBeenCalledWith({contactIds:[item.chatId],title:'Title',dueDate:due,messageId:'a',completed:false,autoExecute:false})
    vi.mocked(todoService.list).mockResolvedValue([{id:'new',contactIds:[item.chatId],messageId:'a'} as any])
    await expect(save()).rejects.toThrow('duplicate')
    expect(todoService.create).toHaveBeenCalledTimes(1)
  })
  it('updates one linked reminder and refuses a workflow task',async()=>{
    const old={id:'old',messageId:'previous',contactIds:[item.chatId],autoExecute:false} as any
    vi.mocked(todoService.list).mockResolvedValue([old])
    vi.mocked(todoService.update).mockResolvedValue(old)
    const save=()=>saveReminder(account(),item,'Later',new Date(),'old')
    await expect(save()).resolves.toBe('old')
    old.autoExecute=true
    await expect(save()).rejects.toThrow('duplicate')
    expect(todoService.update).toHaveBeenCalledTimes(1)
    expect(todoService.create).not.toHaveBeenCalled()
  })
  it('fails closed on revoked task and reply permissions',async()=>{
    env.ai=env.create=false
    await expect(saveReminder(account(),item,'Later',new Date())).rejects.toThrow('denied')
    await expect(draftReply(account(),item)).rejects.toThrow('denied')
    expect(apiClient.request).not.toHaveBeenCalled()
    expect(todoService.create).not.toHaveBeenCalled()
  })
  it.each(['blocked','clear','unavailable'])('rechecks the conversation before billing or saving: %s',async status=>{
    vi.mocked(whatsapp.sendToContent).mockImplementation((_,payload,id)=>response(id,{status}))
    await expect(draftReply(account(),item)).rejects.toThrow()
    await expect(saveReminder(account(),item,'Later',new Date())).rejects.toThrow()
    expect(apiClient.request).not.toHaveBeenCalled()
    expect(todoService.create).not.toHaveBeenCalled()
  })
  it('does not spend credits or touch the composer before the callback time',async()=>{
    const future={...item,kind:'callback' as const,due:Date.now()+3600000}
    vi.mocked(whatsapp.sendToContent).mockImplementation((_,payload,id)=>response(id,{status:'found',item:future}))
    await expect(draftReply(account(),future)).rejects.toThrow('upcoming')
    await expect(insertDraft(account(),future,'Too early')).rejects.toThrow('upcoming')
    expect(apiClient.request).not.toHaveBeenCalled()
    expect(vi.mocked(whatsapp.sendToContent).mock.calls.some(call=>call[1].op==='insert')).toBe(false)
  })
  it('blocks both generation and insertion for a missing callback time', async () => {
    const pending={...item,kind:'callback' as const,mine:false,text:'Call me next week'}
    vi.mocked(whatsapp.sendToContent).mockImplementation((_,payload,id)=>response(id,{status:'found',item:pending}))
    await expect(draftReply(account(),pending)).rejects.toThrow('confirmTime')
    await expect(insertDraft(account(),pending,'Too early')).rejects.toThrow('confirmTime')
    expect(apiClient.request).not.toHaveBeenCalled()
    expect(vi.mocked(whatsapp.sendToContent).mock.calls.some(c=>c[1].op==='insert')).toBe(false)
  })

  it.each([
    ['请明天下午两点半再联系我','upcoming'],
    ['Me chama amanhã às 16h30.','upcoming'],
    ['Llámame mañana a la una.','confirmTime'],
    ['Please call me tomorrow at 4pm London.','confirmTime'],
  ])('gates both reply operations on the interpreted time for %s',async (text,reason)=>{
    const at=new Date(2026,11,17,14,15).getTime()
    const pending={...item,kind:'callback' as const,mine:false,text,at,...suggestedDate(text,at)}
    vi.spyOn(Date,'now').mockReturnValue(new Date(2026,11,18,14,15).getTime())
    try {
      vi.mocked(whatsapp.sendToContent).mockImplementation((_,payload,id)=>response(id,{status:'found',item:pending}))
      await expect(draftReply(account(),pending)).rejects.toThrow(reason)
      await expect(insertDraft(account(),pending,'Too early')).rejects.toThrow(reason)
      expect(apiClient.request).not.toHaveBeenCalled()
      expect(vi.mocked(whatsapp.sendToContent).mock.calls.some(c=>c[1].op==='insert')).toBe(false)
    } finally { vi.mocked(Date.now).mockRestore() }
  })

  it('refuses both draft operations for a previously due but retired message',async()=>{
    const old={...item,mine:false,kind:'callback' as const,due:Date.now()-1000}
    const scope=account()
    const key='wapro.followUp.v1.'+scope.key
    const link={task:'task',kind:'callback',chatId:item.chatId,revision:item.revision,supersededAt:Date.now()}
    localStorage.setItem(key,JSON.stringify({[item.id]:link}))
    try {
      vi.mocked(whatsapp.sendToContent).mockImplementation((_,payload,id)=>response(id,{status:'found',item:old}))
      await expect(draftReply(scope,old)).rejects.toThrow('confirmTime')
      await expect(insertDraft(scope,old,'Old draft')).rejects.toThrow('confirmTime')
      expect(apiClient.request).not.toHaveBeenCalled()
      expect(vi.mocked(whatsapp.sendToContent).mock.calls.some(c=>c[1].op==='insert')).toBe(false)
    } finally { localStorage.removeItem(key) }
  })

  it('rechecks the saved task and source before allowing either reply action', async () => {
    const pending={...item,kind:'callback' as const,mine:false,text:'Call me next week'}
    const scope=account()
    const key='wapro.followUp.v1.'+scope.key
    const link={task:'task',kind:'callback',chatId:item.chatId,revision:item.revision}
    const task={id:'task',contactIds:[item.chatId],messageId:item.id,dueDate:new Date(Date.now()-1000)}
    vi.mocked(whatsapp.sendToContent).mockImplementation((_,payload,id)=>response(id,{status:'found',item:pending}))
    try {
      for(const [record,tasks,reason] of [
        [link,[],'confirmTime'],
        [{...link,revision:'old'},[task],'confirmTime'],
        [link,[{...task,completed:true}],'confirmTime'],
        [link,[{...task,contactIds:['other']}],'confirmTime'],
        [link,[{...task,dueDate:new Date(NaN)}],'confirmTime'],
        [link,[{...task,dueDate:new Date(Date.now()+60000)}],'upcoming'],
      ] as const){
        localStorage.setItem(key,JSON.stringify({[item.id]:record}))
        vi.mocked(todoService.list).mockResolvedValue([...tasks] as any)
        await expect(draftReply(scope,pending)).rejects.toThrow(reason)
        await expect(insertDraft(scope,pending,'Blocked')).rejects.toThrow(reason)
      }
      expect(apiClient.request).not.toHaveBeenCalled()
      expect(vi.mocked(whatsapp.sendToContent).mock.calls.some(c=>c[1].op==='insert')).toBe(false)
    } finally { localStorage.removeItem(key) }
  })

  it('returns an editable draft, then requires a separate explicit insertion',async()=>{
    vi.mocked(apiClient.request).mockResolvedValue({code:0,data:{type:'reply',replyContent:'Hello'}})
    const scope=account()
    await expect(draftReply(scope,item)).resolves.toBe('Hello')
    expect(apiClient.request).toHaveBeenCalledTimes(1)
    expect(vi.mocked(whatsapp.sendToContent).mock.calls.map(c=>c[1].op)).toEqual(['read','read'])
    await insertDraft(scope,item,'Edited')
    expect(whatsapp.sendToContent).toHaveBeenLastCalledWith('SMART_FOLLOW_UP',expect.objectContaining({draft:'Edited',revision:item.revision,op:'insert'}),expect.any(String))
    expect(todoService.update).not.toHaveBeenCalled()
  })
  it.each([{type:'workflow',workflowId:'never'},{type:'reply',replyContent:'  '},{type:'unknown'}])('never executes or fabricates a reply (%j)',async data=>{
    vi.mocked(apiClient.request).mockResolvedValue({code:0,data})
    await expect(draftReply(account(),item)).rejects.toThrow('draftFailed')
    expect(whatsapp.sendToContent).toHaveBeenCalledTimes(1)
  })
  it('ignores late results after identity changes',async()=>{
    vi.mocked(apiClient.request).mockImplementation(async()=>{env.generation++;return {code:0,data:{type:'reply',replyContent:'Ignore'}} as any})
    await expect(draftReply(account(),item)).rejects.toThrow('account')
    const scope=account()
    env.chat='changed'
    await expect(insertDraft(scope,item,'never')).rejects.toThrow('account')
  })
})
