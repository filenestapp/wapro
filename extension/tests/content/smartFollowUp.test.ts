import { describe, it, expect, vi } from 'vitest'
import { callbackHold, afterBusinessDays, recognize, suggestedDate, WEEK, type Line } from '../../content/utils/smartFollowUp'
import { handleFollowUp, inspectChat } from '../../content/services/smartFollowUp'

const friday = new Date(2026,11,18,10,30).getTime()
const wed = new Date(2026,11,16,10,0).getTime()
const owner = '100@c.us'
const chatId = '200@c.us'
const line = (text:string, mine:boolean, at=wed): Line => ({text,mine,at,id:String(at)})
const me = (body:string) => line(body,true)
const customer = (body:string) => line(body,false)

describe('local follow-up evidence',()=>{
  it.each([
    ['我明天下午两点前把报价发给你。','请下周一联系我','每台 750 元'],
    ['I’ll send the quote tomorrow.','Please contact me next Monday','SGD 750 each'],
    ['Te envío la cotización mañana.','Escríbeme el lunes','750 € por unidad'],
    ['Te mando o orçamento amanhã.','Me chama na segunda-feira','R$ 750 por unidade']
  ])('matches promises, callbacks and silent quotes: %s',(promise,call,quote)=>{
    expect(recognize([me(promise),customer('Thanks!')],friday)).toMatchObject({kind:'promise'})
    expect(recognize([customer(promise)],friday)).toBeNull()
    expect(recognize([customer(call),me('OK')],friday)).toMatchObject({kind:'callback'})
    expect(recognize([me(quote)],friday)).toMatchObject({kind:'quote'})
    expect(recognize([me(quote),customer('OK')],friday)).toBeNull()
  })
  it('bases dates on the evidence and counts weekdays across weekends',()=>{
    expect(afterBusinessDays(friday)).toBe(new Date(2026,11,22,10,30).getTime())
    expect(suggestedDate('明天 14:00 前',wed).due).toBe(new Date(2026,11,17,14).getTime())
    expect(suggestedDate('Please call me Monday at 3 pm',friday).due).toBe(new Date(2026,11,21,15).getTime())
    expect(suggestedDate('Call me 03/04',friday).due).toBeUndefined()
    expect(recognize([line('SGD 20 each',true,friday)],friday+2*86400000)).toBeNull()
  })
  it.each(['请明天下午再联系我', 'Call me tomorrow morning', 'Llámame mañana por la tarde', 'Me chama amanhã à tarde', 'Call me tomorrow at 3 pm or 4 pm'])('does not invent a specific time for %s',text=>{
    expect(recognize([customer(text)],friday)).toMatchObject({kind:'callback',due:undefined})
  })
  it.each([
    '请明天或后天再联系我', '请明天、后天再联系我', 'Call me tomorrow or next week',
    'Please call me tomorrow, Monday', 'Call me the day after tomorrow',
    'Llámame hoy o mañana', 'Me chama hoje ou amanhã', 'Llámame pasado mañana',
    'Please contact me tomorrow at 4 pm London time', 'Call me today at 9 am London time.',
    '请明天北京时间下午4点联系我', 'Llámame mañana a las 16:00 hora de Madrid',
    'Me chama amanhã às 16:00 no horário de Brasília',
    'Call me tomorrow at 4 pm +08:00', 'Call me tomorrow at 4 pm -0500',
    'Please call me tomorrow at 4pm (Asia/Tokyo)', 'Call me at 4pm London time',
    ...['HKT','JST','IST','AEST','NZDT','BST','PST','jst'].map(zone=>'Call me tomorrow at 4pm '+zone),
    'Call me tomorrow at 4 pm ABCD', 'Call me tomorrow 4:30 pm, 6pm',
    '请明天上午十点或下午三点联系我', 'Call me tomorrow at 13pm', 'Call me tomorrow at 00:30 AM', 'Call me tomorrow at 4pm or 5pm',
  ])('holds conflicting, invalid or non-local callbacks: %s',text=>{
    expect(recognize([customer(text)],friday)).toMatchObject({kind:'callback',due:undefined,exact:false})
  })

  it.each([
    ['4pm',16,0], ['4 pm',16,0], ['4PM',16,0], ['4 p.m.',16,0], ['4:30p.m.',16,30],
    ['4:30 p. m.',16,30], ['12AM',0,0], ['12:15am',0,15], ['12pm',12,0], ['9AM',9,0],
  ] as const)('reads %s from the message date', (clock,hour,minute)=>{
    expect(recognize([customer('Please call me tomorrow at '+clock+'.')],friday)).toMatchObject({
      kind:'callback', due:new Date(2026,11,17,hour,minute).getTime(), exact:true, dateOnly:false,
    })
  })

  it.each(['Me chama amanhã às 16:00 sobre o pedido', 'CALL ME TOMORROW AT 4 PM', 'Llámame mañana a las 4 p. m.', '请明天下午4点再联系我'])('keeps a clear local time in %s',text=>{
    expect(recognize([customer(text)],friday)).toMatchObject({kind:'callback',due:new Date(2026,11,17,16).getTime()})
  })

  it.each(['请下周一联系我', 'Contact me next Monday', 'Llámame el lunes', 'Me chama na segunda-feira'])('keeps a single explicit weekday: %s',text=>{
    expect(recognize([customer(text)],friday)).toMatchObject({kind:'callback',dateOnly:true,due:new Date(2026,11,21,10).getTime()})
  })

  it.each([
    ['请明天下午两点半再联系我', 14, 30],
    ['请明天下午两点四十五分再联系我', 14, 45],
    ['请明天上午十点半再联系我', 10, 30],
    ['请明天上午10点45分再联系我', 10, 45],
    ['请明天下午三点一刻联系我', 15, 15],
    ['请明天上午十点二十联系我', 10, 20],
    ['请明天上午十点零五分联系我', 10, 5],
    ['请明天下午2:45再联系我', 14, 45],
    ['Me chama amanhã às 16h30.', 16, 30],
    ['Me chama amanhã às 16h00.', 16, 0],
    ['Me chama amanhã às 16h.', 16, 0],
    ['Call me tomorrow at noon.', 12, 0],
    ['Llámame mañana al mediodía.', 12, 0],
    ['Me chama amanhã ao meio-dia.', 12, 0],
  ] as const)('uses the full clock and gates the exact minute: %s', (text,hour,minute)=>{
    const due = new Date(2026,11,17,hour,minute).getTime()
    const item = recognize([customer(text)],friday)
    expect(item).toMatchObject({kind:'callback',due,exact:true,dateOnly:false})
    if (!item || typeof item === 'string') throw new Error('Missing callback')
    expect(callbackHold(item,due-1)).toBe('upcoming')
    expect(callbackHold(item,due)).toBeNull()
  })

  it.each([
    ['还是明天下午三点联系我', 17],
    ['还是周一下午三点联系我', 21],
    ['还是下周一下午三点联系我', 21],
    ['还是 明天 15:00 联系我', 17],
  ] as const)('treats a leading preference as a single request: %s',(text,day)=>{
    expect(recognize([customer(text)],friday)).toMatchObject({
      kind:'callback',text,due:new Date(2026,11,day,15).getTime(),exact:true,dateOnly:false,
    })
  })

  it.each(['明天还是后天下午三点联系我', '还是明天下午三点还是四点联系我',
    '周一还是周二下午三点联系我', '还是明天下午三点左右联系我', '还是明天下午三点伦敦时间联系我'])(
    'does not treat a choice or an uncertain time as a simple preference: %s',text=>{
      expect(recognize([customer(text)],friday)).toMatchObject({kind:'callback',due:undefined,exact:false})
    })

  it('distinguishes three days from two across a month boundary',()=>{
    const start = new Date(2026,11,30,10).getTime()
    expect(suggestedDate('请大后天下午4点联系我',start).due).toBe(new Date(2027,0,2,16).getTime())
    expect(suggestedDate('请后天下午4点联系我',start).due).toBe(new Date(2027,0,1,16).getTime())
  })

  it.each([
    '请明天中午1点联系我','明天晚上12点联系我','请明天三点联系我','明天下午两点半左右再联系我',
    '明天下午三点四刻联系我','明天下午3点65分联系我','明天上午10点45分以后联系我','明天上午10:30:50联系我',
    '请明天上午十点到十一点联系我','请明天下午2点半伦敦联系我','请明天中午再联系我',
    'Call me tomorrow at 4 pm London.', 'Please call me tomorrow at 4pm São Paulo.',
    'Call me tomorrow at 09:30 (Paris)', 'Call me tomorrow at 4 pm tokyo', 'Call me tomorrow at midnight.',
    'Call me tomorrow at half past five', 'Call me tomorrow after lunch', 'Call me tomorrow at 10:3',
    'Call me tomorrow at 4pm-ish', 'Call me tomorrow at 12:00:45 pm', 'Call me tomorrow 2pm + 20 minutes',
    'Llámame mañana a la 1.', 'Llámame mañana a la una.', 'Llámame mañana a las 16:00 hora Madrid.',
    'Llámame mañana a las 16:00 hora española.', 'Me chama amanhã às 16h70.', 'Me chama amanhã às 16h3.',
    'Me chama amanhã às 16h30 e meia.', 'Call me at noon.', 'Me chama às 16h30.', 'Llámame a la una.',
    '请两点半再联系我', 'Call me at five', 'Call me in two hours', '请三小时后再联系我',
    'Llámame a las cinco', 'Me chama às quatro', 'Call me Tuesday or Friday', 'Please call me tomorrow near closing time.',
  ])('never downgrades unresolved time to a whole day: %s',text=>{
    const item = recognize([customer(text)],friday)
    expect(item).toMatchObject({kind:'callback',due:undefined,exact:false})
    if (!item || typeof item === 'string') throw new Error('Missing callback')
    expect(item.dateOnly).not.toBe(true)
    expect(callbackHold(item,friday)).toBe('confirmTime')
  })

  it('does not infer an appointment from an address or a phone number',()=>{
    expect(recognize([customer('Please call me at this number.')],friday)).toBeNull()
    expect(recognize([customer('Please contact me at sales@example.com.')],friday)).toBeNull()
  })

  it('keeps a seller deadline distinct from a customer time window',()=>{
    expect(recognize([me('我明天下午两点前把报价发给你。')],friday)).toMatchObject({
      kind:'promise', due:new Date(2026,11,17,14).getTime(),exact:true,
    })
    expect(recognize([customer('请明天下午两点前联系我')],friday)).toMatchObject({kind:'callback',due:undefined})
  })

  it.each([
    ['I will send you the quote tomorrow at 10 am.',10,0],
    ['I will send the quote tomorrow at 10 am.',10,0],
    ['I’ll email you the quotation tomorrow at 4:30 p.m.',16,30],
    ['We will send you the price tomorrow at 9am.',9,0],
    ['I will send the quote to you tomorrow at 10 am.',10,0],
  ] as const)('preserves the seller deadline in %s',(text,hour,minute)=>{
    expect(recognize([customer('Could you quote for ten units?'),me(text)],friday)).toMatchObject({
      kind:'promise',text,due:new Date(2026,11,17,hour,minute).getTime(),exact:true,dateOnly:false,
    })
  })

  it('does not remove unknown timing qualifiers or invent a date for a promise',()=>{
    for (const text of ['I will send you the quote tomorrow at 10 am London time.', 'I will send you the quote.']) {
      expect(recognize([me(text)],friday)).toMatchObject({kind:'promise',text,due:undefined})
    }
  })

  it('does not confuse a delivery question with a fulfilled quote',()=>{
    const p=me('I will send the quote tomorrow.')
    expect(recognize([p,me('What is your postcode?')],friday)).toMatchObject({kind:'promise'})
    expect(recognize([p,me('I sent the quotation.')],friday)).toBeNull()
    expect(recognize([p,me('SGD 20 each')],wed+60000)).toBeNull()
    expect(recognize([me('If you confirm, I will send a quote')],friday)).toBeNull()
    expect(recognize([customer('Please call me Monday'),customer('Tuesday instead')],friday)).toMatchObject({text:'Tuesday instead'})
  })
  it('pauses payment claims without marking them as a permanent opt-out',()=>{
    expect(recognize([me('SGD 40 each'),customer('I already paid')],friday)).toBe('pause')
  })
  it('does not opt out on quoted or negated instructions',()=>{
    for (const text of ['> Please stop messaging me', "Don't stop messaging me.", 'Do not stop calling me']) {
      expect(recognize([customer(text)],friday)).not.toBe('blocked')
    }
  })
  it.each(["Don't message me again", 'Please do not text me', 'No quiero más mensajes', 'Please stop messaging me','不要再联系我','No me escribas más','Não me mande mais mensagens'])('suppresses %s',text=>{
    expect(recognize([me('SGD 40 each'),customer(text),me('I will send a quote')],friday)).toBe('blocked')
  })
})

describe('customer scheduling corrections',()=>{
  const start = new Date(2026,11,17,10,30).getTime()
  const first = line('Call me tomorrow at 9am.',false,start)
  const update = (text:string,at=start+60000) => line(text,false,at)

  it.each([
    ['Actually, tomorrow at 5pm.',17,0],
    ['Actually, move it to tomorrow at 5pm to discuss the quote.',17,0],
    ['换到明天下午两点半吧，到时聊报价。',14,30],
    ['改到明天下午三点讨论价格。',15,0],
    ['还是明天下午三点',15,0],
    ['还是明天下午三点吧，到时聊报价。',15,0],
    ['还是周五下午三点',15,0],
    ['Cambiar a mañana a las 15:30 para hablar de la cotización.',15,30],
    ['Mudar para amanhã às 16h30 para discutir o orçamento.',16,30],
    ['Please move it to tomorrow at 5 pm.',17,0],
    ['Change it to tomorrow at 3pm.',15,0],
    ['Actually, let’s do tomorrow at 5pm.',17,0],
    ['改至明天下午两点半。',14,30],
    ['换到明天下午两点半吧。',14,30],
    ['改到明天下午两点半。',14,30],
    ['Pode ser amanhã às 16h30?',16,30],
    ['Mejor mañana a las 16:30.',16,30],
    ['Tomorrow at 5pm.',17,0],
    ['明天下午三点一刻',15,15],
  ] as const)('replaces the original evidence and time with %s',(text,hour,minute)=>{
    const last=update(text)
    const due=new Date(2026,11,18,hour,minute).getTime()
    const result=recognize([first,last],friday)
    expect(result).toMatchObject({...last,kind:'callback',due,exact:true})
    if(!result || typeof result==='string') throw new Error('Missing correction')
    expect(callbackHold(result,friday)).toBe('upcoming')
    expect(callbackHold(result,due)).toBeNull()
    expect(recognize([last],friday)).toBeNull()
  })

  it.each([
    'Actually, tomorrow at 2pm London time.', 'Actually, 5 pm.', '5 pm instead',
    'Actually, move it to tomorrow at 5pm London time to discuss the quote.',
    'Please reschedule our call to discuss the quote.', '报价的事改期吧。',
    '还是明天下午三点前', '还是明天还是后天？', '明天还是后天？', '周五还是周一？',
    '改到明天下午三点聊报价，伦敦时间。', '改到明天下午三点还是四点聊报价？',
    '换到明天下午两点半左右吧，到时聊报价。','改到明天下午三点或四点讨论价格。',
    '改到明天聊报价，具体时间再定。', '换到明天下午聊报价吧。',
    '明天下午两点半左右吧', '换到下周吧', '明天下午', 'Mejor mañana a la una.',
    'Pode ser amanhã às 16h30 horário de Brasília?', 'Tomorrow at 2pm London time.',
    '换个时间吧。', '能不能换一个时间？', '改个时间再联系我吧', '另约时间吧', '换个时候吧',
    "Let's do it some other time.", 'Can we find another time?', 'How about a different time?',
    '¿Lo dejamos para otro momento?', 'Vamos marcar outro horário?',
    'Can we reschedule?', '改期吧', '5pm', 'London time.', '北京时间', 'My local time.', 'UTC+8',
    'Actually, can we push it to tomorrow at 5pm London time?', '换到周末吧',
  ])('requires confirmation and does not inherit an old date or time: %s',text=>{
    const last=update(text)
    const result=recognize([first,last],friday)
    expect(result).toMatchObject({...last,kind:'callback',due:undefined,exact:false})
    if(!result || typeof result==='string') throw new Error('Missing correction')
    expect(callbackHold(result,friday)).toBe('confirmTime')
    expect(recognize([last],friday)).toBeNull()
  })

  it.each(['Thanks!', '谢谢', 'Obrigado', 'Gracias', 'Can you send the quote tomorrow?',
    'What is the shipping cost tomorrow?', 'Actually, delivery is tomorrow at 5pm.',
    'Can you send the quote tomorrow instead?', 'Can you reschedule the delivery for tomorrow?',
    '明天发货还是后天发货？', '还是明天发报价吗？', '还是明天发货吗？', '还是明天下午发货吗？', '交期改到明天了吗？', '明天可以改报价吗？',
    'What time is it?', 'Thanks for your time.', '500 units tomorrow', 'At the warehouse tomorrow', '明天下午发货吗？', 'Pode ser a entrega amanhã?', 'The shop opens tomorrow at noon.'])('keeps the appointment across an unrelated message: %s',text=>{
    expect(recognize([first,update(text)],friday)).toMatchObject({...first,kind:'callback',due:new Date(2026,11,18,9).getTime()})
  })

  it.each([
    ['那还是周一下午三点吧。',21,15],
    ['我们还是周三上午十点联系。',23,10],
    ['那还是明天下午三点吧。',18,15],
    ['Then Monday at 3pm.',21,15],
  ] as const)('replaces a due request when a preference has a prefix: %s',(text,day,hour)=>{
    const last=update(text)
    const due=new Date(2026,11,day,hour).getTime()
    const result=recognize([first,last],friday)
    expect(result).toMatchObject({...last,kind:'callback',due,exact:true})
    if(!result || typeof result==='string') throw new Error('Missing correction')
    expect(callbackHold(result,due-1)).toBe('upcoming')
    expect(callbackHold(result,due)).toBeNull()
  })

  it.each([
    '明天还是周一下午三点？','我们还是周三上午十点左右联系。',
    '明天 14:00 前', 'We could do Friday at 4pm to review the quote.',
    'Or maybe on January 15?', '周一', '改到明天', 'Or tomorrow at 4pm?','那还是周一下午三点伦敦时间吧。',
    '报价改到周一下午三点聊吧。','Can we reschedule the quote call to Monday at 5pm?',
    'Or Monday at 3pm?', 'I can’t do 9, make it 5 tomorrow.', 'Would Friday afternoon work for you?',
    '这周三或者下周一都行', '暂定周五下午，等我确认。', '改约吧', '下个月再说',
    '¿El lunes por la mañana te va bien?', 'Talvez amanhã à tarde?', 'Maybe in two days?',
    'Can we do it on 2027-01-11?', 'How about 5pm instead?', '下午三点行不行？',
  ])('stops the old time even when the new proposal is unresolved: %s',text=>{
    const last=update(text)
    const result=recognize([first,last],friday)
    expect(result).toMatchObject({...last,kind:'callback',due:undefined,exact:false})
    if(!result || typeof result==='string') throw new Error('Missing correction')
    expect(callbackHold(result,friday)).toBe('confirmTime')
    expect(callbackHold(result,friday+3*86400000)).toBe('confirmTime')
    expect(recognize([last],friday)).toBeNull()
  })

  it('keeps an undated change pending through thanks and accepts a later explicit replacement',()=>{
    const vague=update('换个时间吧。')
    const thanks=update('谢谢！',start+120000)
    const messages=[first,vague,thanks]
    expect(recognize(messages,friday)).toMatchObject({...vague,kind:'callback',due:undefined})
    const definite=update('换到明天下午两点半吧。',start+180000)
    expect(recognize([...messages,definite],friday)).toMatchObject({...definite,due:new Date(2026,11,18,14,30).getTime()})
    expect(recognize([...messages,update('不要再联系我',start+180000)],friday)).toBe('blocked')
  })

  it.each(['发货换个时间', '发货换个时间吧。', 'Can we arrange delivery some other time?', 'I will send the quote another time.'])(
    'leaves separate business timing alone: %s',text=>{
      expect(recognize([first,update(text)],friday)).toMatchObject({...first,kind:'callback'})
    })

  it('keeps the hold through acknowledgements and resolves only from fresh evidence',()=>{
    const choice=update('明天还是周一下午三点？')
    const ack=update('谢谢！',start+120000)
    const next=update('那还是周一下午三点吧。',start+180000)
    expect(recognize([first,choice,ack],friday)).toMatchObject({...choice,due:undefined})
    expect(recognize([first,choice,ack,next],friday)).toMatchObject({...next,due:new Date(2026,11,21,15).getTime()})
    expect(recognize([first,next,update('不要再联系我',start+240000)],friday)).toBe('blocked')
  })

  it('uses each correction timestamp, keeps the last relevant one and respects opt-out',()=>{
    const last=update('Actually, tomorrow at 5pm.',new Date(2026,11,18,0,5).getTime())
    const messages=[first,update('换到下周吧'),last,update('Thanks!',last.at+1000)]
    expect(recognize(messages,friday)).toMatchObject({...last,due:new Date(2026,11,19,17).getTime()})
    expect(recognize([...messages,update('Please do not call me.',last.at+2000)],friday)).toBe('blocked')
  })

  it('does not change a seller promise or a quote into a callback from a fragment',()=>{
    const fragment=update('Actually, tomorrow at 5pm.')
    expect(recognize([me('I will send you the quote tomorrow at 10 am.'),fragment],friday)).toMatchObject({kind:'promise'})
    expect(recognize([me('SGD 40 each'),fragment],friday)).toBeNull()
  })
})

function fixture(){
  const t=Math.floor(Date.now()/1000)
  const chat={id:{_serialized:chatId},t,formattedTitle:'Test contact'}
  const message={t,body:'I will send a quote tomorrow',type:'chat',id:{_serialized:'source',fromMe:true}}
  const api={conn:{getMyUserId:()=>owner},chat:{
    list:vi.fn(async()=>[chat,{...chat,id:'321@g.us'},{...chat,id:owner},{...chat,archive:true},{...chat,t:t-8*86400}]),
    get:vi.fn(async()=>chat),getMessages:vi.fn(async()=>[message]),
    getActiveChat:()=>chat,setInputText:vi.fn(),sendTextMessage:vi.fn(),markIsRead:vi.fn()
  }}
  return {api,chat,message,t}
}

describe('selected private chat bridge',()=>{
  it.each([
    { formattedTitle:'Meta AI' },
    { formattedTitle:'\u200eＭＥＴＡ\u00a0AI\u200f' },
    { formattedTitle:'', contact:{pushname:'meta ai'} },
    { contact:{verifiedName:'Meta AI'} },
    { contact:{isMetaAI:true} },
    { isBot:true },
    { id:{_serialized:chatId,isBot(){return this._serialized===chatId}} },
    { contact:{isBot:()=>true} },
    { contact:{id:{isBot:true}} },
    { previewMessage:{type:'rich_response'} },
    { previewMessage:{type:'bot_response'} },
  ])('excludes bot metadata before history access for list, read and insert: %j',async metadata=>{
    const {api,chat}=fixture()
    Object.assign(chat,metadata)
    expect(await handleFollowUp({owner,op:'list'},api)).toEqual([])
    for(const op of ['read','insert'] as const){
      await expect(handleFollowUp({owner,op,chatId,draft:'draft'},api)).rejects.toThrow('unavailable')
    }
    expect(api.chat.getMessages).not.toHaveBeenCalled()
    expect(api.chat.setInputText).not.toHaveBeenCalled()
  })

  it('does not classify a person by a forwarded bot message or an outgoing preview',async()=>{
    const {api,chat}=fixture()
    const contact={isBot(){throw new Error('flag not loaded')}}
    for(const previewMessage of [{type:'rich_response',isForwarded:true},{type:'bot_response',id:{fromMe:true}}]){
      Object.assign(chat,{contact,previewMessage})
      expect(await handleFollowUp({owner,op:'list'},api)).toEqual([{chatId,name:'Test contact'}])
    }
    expect(api.chat.getMessages).not.toHaveBeenCalled()
  })

  it('keeps ordinary businesses with similar names and checks bot flags again after selection',async()=>{
    const {api,chat}=fixture()
    const id={_serialized:chatId,isBot:vi.fn(()=>false)}
    Object.assign(chat,{id,formattedTitle:'Meta AI Consulting',contact:{name:'Botanica',isBot:false}})
    expect(await handleFollowUp({owner,op:'list'},api)).toEqual([{chatId,name:'Meta AI Consulting'}])
    id.isBot.mockReturnValue(true)
    await expect(handleFollowUp({owner,op:'read',chatId},api)).rejects.toThrow('unavailable')
    expect(api.chat.getMessages).not.toHaveBeenCalled()
  })

  it('enumerates metadata only and reads at most 60 without media, read receipts or sends',async()=>{
    const {api}=fixture()
    expect(await handleFollowUp({owner,op:'list'},api)).toEqual([{chatId,name:'Test contact'}])
    expect(api.chat.getMessages).not.toHaveBeenCalled()
    const value=await handleFollowUp({owner,op:'read',chatId},api)
    expect(value).toMatchObject({status:'found',item:{id:'source',kind:'promise',chatId}})
    expect(api.chat.getMessages).toHaveBeenCalledWith(chatId,{count:60})
    expect(api.chat.markIsRead).not.toHaveBeenCalled()
    expect(api.chat.sendTextMessage).not.toHaveBeenCalled()
    await expect(handleFollowUp({owner,op:'read',chatId:'321@g.us'},api)).rejects.toThrow('unavailable')
    await expect(handleFollowUp({owner:'201@c.us',op:'read',chatId},api)).rejects.toThrow('account')
    expect(api.chat.getMessages).toHaveBeenCalledTimes(1)
  })
  it('excludes old, unavailable, unknown, quoted-only and forwarded material',async()=>{
    const {chat,message,t}=fixture()
    for(const msg of [{...message,t:t-WEEK/1000-1},{...message,isForwarded:true},{...message,type:'ptt'},
      {...message,id:'no-direction'},{...message,body:'> I will send a quote tomorrow'}]){
      expect((await inspectChat(chat,[msg])).status).toBe('unavailable')
    }
    expect((await inspectChat(chat,[message,...Array(20).fill({...message,body:'ok'})])).status).toBe('clear')
    expect((await inspectChat({...chat,previewMessage:{t:t+1}},[message])).status).toBe('unavailable')
  })

  it.each([15,20,45])('keeps the question before a series of %i pictures',async count=>{
    const {api,t}=fixture()
    const text=(i:number,body:string,extra={})=>({t:t-100+i,body,type:'chat',id:{_serialized:'m'+i,fromMe:false},...extra})
    const questions=Array.from({length:8},(_,i)=>text(i,'Question '+i))
    const pictures=Array.from({length:count},(_,i)=>text(10+i,'',{type:'image'}))
    api.chat.getMessages.mockResolvedValue([...questions,...pictures] as any)
    const result=await handleFollowUp({owner,op:'read',chatId,texts:true},api) as any
    expect(result.status).toBe('clear')
    expect(result.lines.map((l:any)=>l.media||l.text)).toEqual([...questions.map(q=>q.body),'image'])
    expect(result.lines.at(-1).id).toBe('m'+(9+count))
  })
  it('joins only the same media from the same side, and shares at most twenty messages',async()=>{
    const {api,t}=fixture()
    const msg=(i:number,type:string,fromMe:boolean,body='')=>({t:t-100+i,body,type,id:{_serialized:'m'+i,fromMe}})
    api.chat.getMessages.mockResolvedValue([msg(0,'chat',false,'Which one?'),msg(1,'image',false),msg(2,'image',true),
      msg(3,'image',true),msg(4,'ptt',true),msg(5,'chat',true,'These'),msg(6,'ptt',true)] as any)
    const read=async()=>(await handleFollowUp({owner,op:'read',chatId,texts:true},api) as any).lines
    expect((await read()).map((l:any)=>l.id)).toEqual(['m0','m1','m3','m4','m5','m6'])
    api.chat.getMessages.mockResolvedValue(Array.from({length:40},(_,i)=>msg(i,'chat',false,'Line '+i)) as any)
    expect((await read()).map((l:any)=>l.id)).toEqual(Array.from({length:20},(_,i)=>'m'+(20+i)))
    // An opt-out before the latest twenty messages also keeps the chat from the AI.
    api.chat.getMessages.mockResolvedValue([msg(0,'chat',false,'Stop messaging me'),
      ...Array.from({length:30},(_,i)=>msg(i+1,'chat',false,'Line '+i))] as any)
    expect(await read()).toBeUndefined()
  })

  it('shares the readable texts only when the scan asks, and never after an opt-out',async()=>{
    const {api,t}=fixture()
    const text=(id:string,body:string,extra={})=>({t,body,type:'chat',id:{_serialized:id,fromMe:false},...extra})
    api.chat.getMessages.mockResolvedValue([text('a','Can I collect it?'),text('b','photo',{type:'image',caption:'red one'}),text('v','',{type:'ptt'}),text('s','',{type:'sticker'}),text('g','',{type:'image',isGroupMsg:true}),text('c','I want a refund')] as any)
    expect(await handleFollowUp({owner,op:'read',chatId},api)).toEqual({status:'pause'})
    expect(await handleFollowUp({owner,op:'read',chatId,texts:true},api)).toEqual({status:'pause',lines:[
      {id:'a',mine:false,at:t*1000,text:'Can I collect it?'},{id:'b',mine:false,at:t*1000,text:'',media:'image'},
      {id:'v',mine:false,at:t*1000,text:'',media:'audio'},{id:'c',mine:false,at:t*1000,text:'I want a refund'}]})
    api.chat.getMessages.mockResolvedValue([text('a','Can I collect it?'),text('b','Stop messaging me')] as any)
    expect(await handleFollowUp({owner,op:'read',chatId,texts:true},api)).toEqual({status:'blocked'})
  })
  it.each(['Actually, tomorrow at 2pm London time.', '明天还是周一下午三点？', 'Or Monday at 3pm?', '换个时间吧。', "Let's do it some other time."])(
    'rejects an old draft and holds an uncertain correction: %s',async text=>{
    const {api,message,t}=fixture()
    const original={...message,id:{_serialized:'original',fromMe:false},body:'Call me today at 9am.',t:t-86400}
    api.chat.getMessages.mockResolvedValue([original])
    const read=()=>handleFollowUp({owner,chatId,op:'read'},api)
    const old=await read()
    const correction={...original,id:{_serialized:'new',fromMe:false},body:text,t:t-86340}
    api.chat.getMessages.mockResolvedValue([correction,original])
    const current=await read()
    expect(current.item).toMatchObject({text:correction.body,at:correction.t*1000,due:undefined})
    expect(current.item.id).not.toBe(old.item.id)
    const insert=(revision:string)=>handleFollowUp({owner,chatId,op:'insert',draft:'Draft',revision},api)
    await expect(insert(old.item.revision)).rejects.toThrow('stale')
    await expect(insert(current.item.revision)).rejects.toThrow('confirmTime')
    expect(api.chat.setInputText).not.toHaveBeenCalled()
    expect(api.chat.sendTextMessage).not.toHaveBeenCalled()
  })
  it('also rejects an early insert at the page host',async()=>{
    const {api,message}=fixture()
    message.body='Contact me tomorrow at 3 pm'
    message.id.fromMe=false
    const current=await handleFollowUp({owner,chatId,op:'read'},api)
    await expect(handleFollowUp({owner,chatId,op:'insert',draft:'Test',revision:current.item.revision},api)).rejects.toThrow('upcoming')
    expect(api.chat.setInputText).not.toHaveBeenCalled()
  })
  it.each(['请下周再联系我','Please contact me tomorrow at 4 pm my time','请明天或后天再联系我','Call me today at 9 am London time.', 'Call me tomorrow at 4 pm London.', 'Llámame mañana a la una.', '明天晚上12点联系我'])('rejects unresolved time at the host: %s',async text=>{
    const {api,message}=fixture()
    message.body=text
    message.id.fromMe=false
    const current=await handleFollowUp({owner,chatId,op:'read'},api)
    expect(current.item).toMatchObject({kind:'callback',due:undefined})
    await expect(handleFollowUp({owner,chatId,op:'insert',draft:'Too early',revision:current.item.revision},api)).rejects.toThrow('confirmTime')
    const req={owner,chatId,op:'insert' as const,draft:'Too early',revision:current.item.revision}
    const proof={chatId,taskId:'t1',messageId:current.item.id,revision:current.item.revision,due:Date.now()}
    for(const patch of [{chatId:'other'},{messageId:'other'},{revision:'other'},{due:NaN}]){
      await expect(handleFollowUp({...req,confirmation:{...proof,...patch}},api)).rejects.toThrow('confirmTime')
    }
    await expect(handleFollowUp({...req,confirmation:{...proof,due:Date.now()+60000}},api)).rejects.toThrow('upcoming')
    expect(api.chat.setInputText).not.toHaveBeenCalled()
  })
  it('verifies account, evidence, active chat and composer before insertion',async()=>{
    const {api}=fixture()
    const current=await handleFollowUp({owner,chatId,op:'read'},api)
    const req={owner,chatId,op:'insert' as const,draft:'Just following up',revision:current.item.revision}
    const root=document.createElement('div')
    root.id='main'
    root.innerHTML='<footer><div role="textbox" contenteditable="true">unsent</div></footer>'
    document.body.append(root)
    const editor=root.querySelector('div')!
    try {
      await expect(handleFollowUp(req,api)).rejects.toThrow('occupied')
      editor.textContent=''
      await expect(handleFollowUp({...req,revision:'stale'},api)).rejects.toThrow('stale')
      const active=api.chat.getActiveChat
      api.chat.getActiveChat=()=>({...active(),id:{_serialized:'300@c.us'}})
      await expect(handleFollowUp(req,api)).rejects.toThrow('wrongChat')
      expect(api.chat.setInputText).not.toHaveBeenCalled()
      api.chat.getActiveChat=active
      api.chat.setInputText.mockImplementation((s:string)=>{editor.textContent=s})
      await expect(handleFollowUp(req,api)).resolves.toBe(true)
      expect(api.chat.sendTextMessage).not.toHaveBeenCalled()
    } finally { root.remove() }
  })
})
