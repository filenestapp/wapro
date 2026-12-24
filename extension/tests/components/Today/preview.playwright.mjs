// Run from extension/ with PLAYWRIGHT_PATH pointing at an installed playwright package.
// All browser requests are intercepted. No WhatsApp session or live APIs are used.
import { createRequire } from 'node:module'
import { readFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import postcss from 'postcss'
import tailwind from 'tailwindcss'
import config from '../../../tailwind.config.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const output = process.env.TODAY_EVIDENCE
// TODAY_PART=ai or base runs one half, so both can run at the same time. Without it everything runs.
const part = process.env.TODAY_PART
const builtHost = process.env.USE_BUILT_HOST === '1'
if (output) await mkdir(output, { recursive: true })
const screen = async (p,name) => {
  if (output) await p.screenshot({path:resolve(output,name+'.png')})
}
const css = (await postcss([tailwind(config)]).process(await readFile('src/index.css','utf8'),{from:undefined})).css
const services = {
  database: 'export const getCurrentDatabase=()=>window.todos,getDatabaseForUser=()=>window.todos',
  whatsapp: 'export default window.wa',
  todoService: 'export const todoService=window.todos',
  authService: 'export const authService=window.auth',
  apiClient: 'export const apiClient=window.api',
  useTranslation: 'export const useTranslation=()=>window.translator',
  functions: 'export const GetTodoBadgeCount=async()=>({pendingCount:0,overdueCount:0}),isBirthdayToday=()=>false',
  debug: 'export const debugLogger=console',
  ...Object.fromEntries(['contactService','campaignService','timeBasedReplyService'].map(name=>[name,'export const '+name+'={list:async()=>[]}'])),
}
const setup = () => {
  if(location.search.includes('fresh'))localStorage.clear()
  document.documentElement.dataset.waProDesktop='true'
  const owner='100@c.us'
  const now=Math.floor(Date.now()/1000)
  const date=(days,hour)=>{const d=new Date();d.setDate(d.getDate()-days);d.setHours(hour,0,0,0);return d.getTime()/1000}
  const chats=['David Chen','Maria Lopez','John Smith','Sofia Ruiz','Rafael Costa'].map((name,i)=>({
    formattedTitle:name,id:(200+i)+'@c.us',t:now
  }))
  if(location.search.includes('lang=pt'))chats[0].formattedTitle='EmpresaInternacionalDeFornecimentoDeEquipamentos'.repeat(3)
  const msg=(n,fromMe,body,t)=>({id:{_serialized:String(n),fromMe},type:'chat',body,t})
  const inputs=[
    [msg(1,false,'Can you quote for ten units?',date(1,15)),msg(2,true,'I will send you the quote tomorrow at 10 am.',date(1,16))],
    [msg(3,false,'Escríbeme el viernes a las 10:30.',date(3,15))],
    [msg(4,true,'SGD 1,500 for 10 chairs.',date(2,9))],
    [msg(5,false,'No me escribas más.',now)],
    []
  ]
  const store=['Confirm shipping quantities','Prepare the meeting notes'].map((title,i)=>({id:'t'+i,title,contactIds:[],dueDate:new Date((now+3600*(i+1))*1000)}))
  const upcoming=location.search.includes('case=future')
  if(upcoming)inputs[1][0].body='Escríbeme el lunes a las 10:30.'
  window.calls={reads:[],ai:0,sends:0,inserts:0}
  window.store=store
  window.inputs=inputs
  window.WPP={conn:{getMyUserId:()=>owner},chat:{
    list:async()=>chats,
    get:id=>chats.find(c=>c.id===id),
    async getMessages(id){
      window.calls.reads.push(id)
      if(window.delay)await new Promise(r=>setTimeout(r,window.delay))
      return inputs[chats.findIndex(c=>c.id===id)]
    },
    getActiveChat:()=>chats[window.active??2],
    setInputText:text=>{window.calls.inserts++;document.querySelector('[contenteditable]').textContent=text},
    sendTextMessage:()=>window.calls.sends++
  }}
  window.auth={isAuthenticated:()=>!location.search.includes('signedOut'),getSessionGeneration:()=>window.generation||0,getState:()=>({userId:1,lastPermissions:{operations:{smartReply:true,'todolist:create':true,'todolist:update':true}}})}
  window.todos={list:async()=>[...store],create:async(data)=>{const row={...data,id:'new'+store.length};store.push(row);return row},
    update:async(id,data)=>Object.assign(store.find(t=>t.id===id),data)}
  window.api={request:async(path,options)=>{
    if(path==='/billing/subscription')return {code:0,data:{aiCreditsRemaining:window.credits??50}}
    if(path==='/user/ai/follow-up/analyze'){window.batches=[...(window.batches||[]),options.body];return window.analyze(options.body)}
    window.calls.ai++;if(window.quota)throw {status:429};return {code:0,data:{type:'reply',replyContent:'Any questions about the quote?'}}}}
  window.wa={
    on(type,fn){if(type==='ready')window.reload=fn},off(){},getConnectionInfo:()=>({ready:true,user:{id:owner}}),
    request:async(type,{chatId})=>{if(type==='OPEN_CHAT')window.active=chats.findIndex(c=>c.id===chatId)},
    sendToContent(type,payload,requestId){window.postMessage({type,payload,requestId},location.origin)},
    getWaitingChats:async()=>upcoming?[1,3,4].map(i=>({
      chatId:chats[i].id,name:chats[i].formattedTitle,kind:'text',unreadCount:1,
      timestamp:inputs[i][0]?.t??now,lastMessage:inputs[i][0]?.body??'Can I collect my order?'
    })):['Chen','Lucas Silva','Aisha Rahman'].map((name,i)=>({
      name,chatId:(500+i)+'@c.us',kind:'text',timestamp:now-1000*(3-i),unreadCount:2-i,
      lastMessage:['Can you deliver on Saturday?','Tem o modelo azul em estoque?','Can I collect my order this afternoon?'][i]
    }))
  }
}
const script = (await build({
  stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {ExtensionPermissionProvider} from './src/contexts/ExtensionPermissionContext'
    import {followUpEvent} from './content/services/smartFollowUp/bridge'
    import {serveFollowUp} from './content/services/smartFollowUp'
    import Today from './src/pages/Today'
    import {translations} from './src/i18n/translations'
    window.addEventListener('message',e=>{
      if(e.data.type==='SMART_FOLLOW_UP')followUpEvent(e,null)
      if(!${builtHost} && e.data.type==='SMART_FOLLOW_UP_HOST')serveFollowUp(e.ports[0])
      if(e.data.type==='PANEL_MESSAGE')window.postMessage(e.data.message,location.origin)
    })
    const lang=new URLSearchParams(location.search).get('lang')
    const t=(key,args={})=>(translations[lang][key]||key).replace(/[{](\\w+)[}]/g,(_,k)=>args[k])
    window.translator={currentLanguage:lang,t}
    window.t=t
    const denied=new URLSearchParams(location.search).get('deny')
    createRoot(document.getElementById('root')).render(<ExtensionPermissionProvider pagePermissions={{todolist:denied!=='page'}} operationPermissions={{smartReply:true,'todolist:create':denied!=='create','todolist:update':true}}><Today onPageChange={()=>{}}/></ExtensionPermissionProvider>)
  `},
  bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'synthetic',setup(builder){
    builder.onResolve({filter:/^\./},args=>{
      const name=args.path.split('/').pop()
      if(Object.hasOwn(services,name) && (args.path.includes("/services/") || args.path.includes("/hooks/") || args.path.includes("/utils/") || /\/smartFollowUp(Ai)?\.ts$/.test(args.importer)))return {path:name,namespace:'synthetic'}
    })
    builder.onLoad({filter:/.*/,namespace:'synthetic'},args=>({contents:services[args.path]}))
  }}]
})).outputFiles[0].text
const browser=await chromium.launch({channel:'chrome',headless:true})
try {
 const page=await browser.newPage({timezoneId:'Asia/Singapore'})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(3000)
 await page.clock.setFixedTime(new Date('2026-12-18T02:30:00Z'))
 await page.route('**/*',route=>{
   if(!/^https:\/\/(fixture\.test|web\.whatsapp\.com)\//.test(route.request().url())){errors.push('unexpected request');return route.abort()}
   return route.fulfill({contentType:'text/html',body:'<style>'+css+'</style><div class="flex flex-col h-screen" id="root"></div><div id="main"><footer><div contenteditable="true" role="textbox"></div></footer></div>'})
 })
 async function open(lang,width,dark=false,future=false,deny='',site='https://fixture.test/?desktop=true'){
   await page.setViewportSize({width,height:730})
   await page.goto(site+'&lang='+lang+(future?'&case=future':'')+(deny&&'&deny='+deny))
   await page.evaluate(setup)
   if(dark)await page.evaluate(()=>document.documentElement.classList.add('dark'))
   if (builtHost) await page.addScriptTag({path:resolve('dist/content/wa-inject.js')})
   await page.addScriptTag({content:script})
   await page.locator('h1').filter({hasText:future?'3':'5'}).waitFor()
 }
 const label=key=>page.evaluate(k=>window.t(k),key)
 const click=async (key,where=page)=>where.getByRole('button',{name:await label(key),exact:true}).first().click()
 const dlg=page.locator('dialog')
 async function scan(){
   await click('sf_find')
   await click('sf_select')
   await click('sf_start')
   await dlg.getByText(await label('sf_results'),{exact:true}).waitFor()
 }
 async function check(exp,expected){assert.deepEqual(await page.evaluate(exp),expected,exp)}
 if(part!=='base'){
 // The AI scan: only in the browser panel, after the free check and a second confirmation.
 const browserPanel='https://web.whatsapp.com/?panel=browser&fresh'
 async function openAi(lang,width,dark=false,deny='',site=browserPanel){
   await open(lang,width,dark,false,deny,site)
   await page.evaluate(async()=>{
     const t=Math.floor(Date.now()/1000)
     const chats=await window.WPP.chat.list()
     for(let i=5;i<13;i++){
       chats.push({formattedTitle:'Client '+i,id:(200+i)+'@c.us',t})
       window.inputs.push([{id:{_serialized:'q'+i,fromMe:false},type:'chat',body:'I want to collect order A'+i+' on Monday',t}])
     }
     window.analyze=async body=>({code:0,data:{creditsCharged:2,chats:body.chats.map(c=>{
       const m=c.messages.find(x=>x.text.includes('collect order'))
       return {ref:c.ref,status:'ok',suggestions:m?[{kind:'request',action:'Prepare '+m.text.match(/A\d+/)[0],
         dueAt:m.text.includes('A6')?null:Date.parse('2026-12-21T02:00:00Z'),dateOnly:true,sourceRef:m.ref}]:[]}
     })}})
   })
 }
 const toConsent=async()=>{
   await click('sf_find');await click('sf_select');await click('sf_start')
   await dlg.getByText(await label('sf_consent'),{exact:true}).waitFor()
 }
 const fits=()=>check('document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth',true)
 for(const [lang,width,dark] of [['zh',690,false],['en',440,true],['pt',320,false],['es',690,true]]){
   await openAi(lang,width,dark)
   // Client 5 has a to-do from another message and one added by hand. The completed one does not count.
   await page.evaluate(()=>{
     const dueDate=new Date('2026-12-22T01:00:00Z')
     window.store.push({id:'e1',title:'Pack the order',messageId:'other',contactIds:['205@c.us'],dueDate},
       {id:'e2',title:'Ask for the address',contactIds:['205@c.us'],dueDate},
       {id:'e3',title:'Finished earlier',contactIds:['205@c.us'],dueDate,completed:true})
     window.reload()
   })
   await toConsent()
   // Thirteen chats: one asked for no contact and one has no text, so eleven chats make two batches.
   const text=await dlg.innerText()
   assert(text.includes(await page.evaluate(()=>window.t('sf_consentSend',{count:11}))),text)
   assert(text.includes(await page.evaluate(()=>window.t('sf_consentCost',{batches:2,credits:4}))),text)
   assert(text.includes(await page.evaluate(()=>window.t('sf_consentLeft',{count:50}))),text)
   assert(text.includes(await page.evaluate(()=>window.t('sf_consentSkipped',{count:2}))),text)
   await fits()
   await check('window.batches',undefined)
   await screen(page,lang+'-ai-consent')
   await click('sf_analyze',dlg)
   await dlg.getByText(await page.evaluate(()=>window.t('sf_aiSummary',{count:11,total:13}))).waitFor()
   await check('window.batches.map(b=>b.chats.length)',[10,1])
   await check('/@c\\.us|David|Client|Maria|escribas/.test(JSON.stringify(window.batches))',false)
   await check('window.batches[0].timeZone','Asia/Singapore')
   await fits()
   await screen(page,lang+'-ai-results')
   assert.equal(await dlg.locator('form').count(),8)
   const client=n=>dlg.locator('section').filter({has:page.getByRole('heading',{name:'Client '+n,exact:true})})
   const existing=async count=>(await client(5).innerText()).includes(await page.evaluate(c=>window.t('sf_existing',{count:c}),count))
   assert(await existing(2))
   assert.match(await client(5).innerText(),/Pack the order · [^\n]+\n+Ask for the address · /)
   assert(!(await dlg.innerText()).includes('Finished earlier'))
   assert.equal(await dlg.getByText('Pack the order').count(),1)
   await check('/Pack the order|Ask for the address/.test(JSON.stringify(window.batches))',false)
   await client(5).scrollIntoViewIfNeeded()
   await screen(page,lang+'-ai-existing')
   const card=n=>dlg.locator('form').filter({hasText:'order A'+n+' '})
   await card(5).locator('input').first().fill('Pack order A5')
   assert.equal(await card(5).locator('input[type=datetime-local]').inputValue(),'2026-12-21T10:00')
   await card(5).getByRole('button',{name:await label('sf_save')}).click()
   await card(5).getByText(await label('todayTodoAdded')).waitFor()
   assert(await existing(2),'a to-do added here is not listed as an existing one')
   await check('[window.store.length,window.store[5].title,window.store[5].messageId,window.store[5].contactIds,window.store[5].autoExecute,window.store[5].dueDate.toISOString()]',
     [6,'Pack order A5','q5',['205@c.us'],false,'2026-12-21T02:00:00.000Z'])
   // No clear time: the field is empty and nothing is saved until the user chooses one.
   assert.equal(await card(6).locator('input[type=datetime-local]').inputValue(),'')
   await card(6).getByRole('button',{name:await label('sf_save')}).click()
   await check('window.store.length',6)
   // The customer opts out after the analysis.
   await page.evaluate(()=>window.inputs[7].push({id:{_serialized:'stop7',fromMe:false},type:'chat',body:'Stop messaging me',t:Math.floor(Date.now()/1000)}))
   await card(7).getByRole('button',{name:await label('sf_save')}).click()
   await card(7).getByText(await label('sf_blocked')).waitFor()
   await check('window.store.length',6)
   // Another tab stored a stop. The newest messages no longer show the opt-out.
   await page.evaluate(()=>{const k=Object.keys(localStorage).find(k=>localStorage[k].includes('stop:'))
     localStorage[k]=JSON.stringify({...JSON.parse(localStorage[k]),'stop:208@c.us':{stopped:true}})})
   await card(8).getByRole('button',{name:await label('sf_save')}).click()
   await card(8).getByText(await label('sf_blocked')).waitFor()
   await check('window.store.length',6)
   // Closing asks once, because the other suggestions exist only here.
   await page.keyboard.press('Escape')
   await dlg.getByText(await label('sf_leave')).waitFor()
   await fits()
   await screen(page,lang+'-ai-leave')
   await click('sf_stay',dlg)
   assert.equal(await dlg.locator('form').count(),8)
   await page.keyboard.press('Escape')
   await click('sf_discard',dlg)
   await dlg.waitFor({state:'hidden'})
   await check('window.calls.ai+window.calls.sends+window.calls.inserts',0)
   await check('/collect order|Prepare/.test(JSON.stringify(localStorage))',false)
 }
 // The waiting list opens the picker with its chats selected and first. The free check and the consent follow.
 const analyseWaiting=()=>click('todayAnalyzeWaiting')
 const waitFor=async(ids,extra=[])=>page.evaluate(([ids,extra])=>{
   const list=window.wa.getWaitingChats
   window.wa.getWaitingChats=async()=>{
     const [row]=await list(),chats=await window.WPP.chat.list()
     return [...ids.map(i=>({...row,chatId:chats[i].id,name:chats[i].formattedTitle})),...extra.map(name=>({...row,chatId:'900@c.us',name}))]
   }
 },[ids,extra])
 const refresh=async count=>{
   await page.evaluate(()=>window.reload())
   await page.locator('h1').filter({hasText:String(count)}).waitFor()
 }
 const costOf=(count,credits)=>page.evaluate(a=>window.t('sf_pickerCost',a),{count,credits})
 for(const [lang,width,dark] of [['zh',690,false],['en',440,true],['pt',320,false],['es',690,true]]){
   await openAi(lang,width,dark)
   // Eleven listed chats, one of them twice: one has no text to send. "Shop assistant" is not in the picker.
   await waitFor([12,11,10,9,8,7,6,5,4,0,2,11],['Shop assistant'])
   await refresh(15)
   await check('document.querySelector("#root>div").scrollWidth <= innerWidth',true)
   await screen(page,lang+'-waiting-analyse')
   await analyseWaiting()
   await dlg.waitFor({state:'visible'})
   assert.equal(await dlg.getByRole('checkbox',{checked:true}).count(),11)
   assert.equal(await dlg.getByRole('checkbox',{name:'Client 11'}).count(),1)
   assert.deepEqual((await dlg.locator('label').allInnerTexts()).slice(0,3).map(s=>s.trim()),['Client 12','Client 11','Client 10'])
   assert((await dlg.innerText()).includes(await label('sf_notScannable')+' Shop assistant'))
   // Two batches for eleven chats, one for ten.
   await dlg.getByText(await costOf(11,4)).waitFor()
   await dlg.getByRole('checkbox',{name:'Client 12'}).uncheck()
   await dlg.getByText(await costOf(10,2)).waitFor()
   await dlg.getByRole('checkbox',{name:'Client 12'}).check()
   await fits()
   await screen(page,lang+'-waiting-picker')
   await check('window.calls.reads',[])
   await click('sf_start',dlg)
   await dlg.getByText(await label('sf_consent'),{exact:true}).waitFor()
   const text=await dlg.innerText()
   assert(text.includes(await page.evaluate(()=>window.t('sf_consentCost',{batches:1,credits:2}))),text)
   assert(text.includes(await page.evaluate(()=>window.t('sf_consentSkipped',{count:1}))+' Rafael Costa'),text)
   await fits()
   await screen(page,lang+'-waiting-consent')
   await check('window.batches',undefined)
   await click('sf_analyze',dlg)
   await dlg.getByText(await page.evaluate(()=>window.t('sf_aiSummary',{count:10,total:11}))).waitFor()
   await check('window.batches.map(b=>b.chats.length)',[10])
 }
 // Signed out the picker names the reason and no price. The desktop panel has no button.
 await openAi('en',690,false,'',browserPanel+'&signedOut')
 await analyseWaiting()
 await dlg.getByText(await label('sf_aiSignIn')).waitFor()
 assert.equal(await dlg.getByRole('checkbox',{checked:true}).count(),0)
 await openAi('en',690,false,'','https://fixture.test/?desktop=true&fresh')
 assert.equal(await page.getByRole('button',{name:await label('todayAnalyzeWaiting')}).count(),0)
 // Free check only, no suggestions sent.
 await openAi('en',690)
 await toConsent();await click('sf_localOnly',dlg)
 await dlg.getByText(await label('sf_results'),{exact:true}).waitFor()
 assert.equal(await dlg.locator('blockquote').count(),3)
 await check('window.batches',undefined)
 // Stopping keeps the batch on its way and sends no other. Escape does the same as the button.
 for(const stop of [()=>click('sf_aiStop',dlg),()=>page.keyboard.press('Escape')]){
   await openAi('en',690)
   await page.evaluate(()=>{const answer=window.analyze;window.analyze=async b=>{await new Promise(r=>window.release=r);return answer(b)}})
   await toConsent();await click('sf_analyze',dlg)
   await page.waitForFunction(()=>window.release)
   await screen(page,'ai-progress')
   await stop()
   await dlg.getByText(await label('sf_aiStopping')).waitFor()
   await page.evaluate(()=>window.release())
   await dlg.getByText(await page.evaluate(()=>window.t('sf_aiSummary',{count:10,total:13}))).waitFor()
   await check('window.batches.length',1)
   assert((await dlg.innerText()).includes('Client 12'))
 }
 // After an account change nothing of the old account appears, and the dialog can be closed.
 await openAi('en',690)
 await page.evaluate(()=>{const answer=window.analyze;window.analyze=async b=>{await new Promise(r=>window.release=r);return answer(b)}})
 await toConsent();await click('sf_analyze',dlg)
 await page.waitForFunction(()=>window.release)
 await page.evaluate(()=>{window.generation=1;window.release()})
 await page.keyboard.press('Escape')
 await dlg.waitFor({state:'hidden'})
 await check('window.batches.length',1)
 assert.equal(await page.getByText('Prepare A5').count(),0)
 // A refusal midway keeps the finished batch and says why.
 for(const [error,text] of [
   [{status:429,code:'AI_QUOTA_EXCEEDED'},['sf_quota']],
   [{status:429,code:429,data:{retryAfterSeconds:42}},['sf_wait',{count:42}]],
   [{status:0,code:-2},['sf_lost']],
 ]){
   await openAi('en',690)
   await page.evaluate(e=>{const answer=window.analyze;window.analyze=async b=>{if(window.batches.length>1){window.credits=46;throw e}return answer(b)}},error)
   await toConsent();await click('sf_analyze',dlg)
   await dlg.getByText(await page.evaluate(([k,a])=>window.t(k,a),text)).waitFor()
   assert.equal(await dlg.locator('form').count(),7)
   await check('window.batches.length',2)
 }
 await screen(page,'ai-lost')
 // Too few credits, no to-do access, signed out and the desktop panel.
 await openAi('en',690)
 await page.evaluate(()=>window.credits=1)
 await toConsent()
 assert(await dlg.getByRole('button',{name:await label('sf_analyze')}).isDisabled())
 await openAi('en',690,false,'page')
 await toConsent()
 await dlg.getByText(await label('sf_consentPlan')).waitFor()
 await click('sf_analyze',dlg)
 await dlg.getByText('Prepare A5',{exact:true}).waitFor()
 assert.equal(await dlg.getByRole('button',{name:await label('sf_save')}).count(),0)
 await screen(page,'ai-no-todos')
 for(const [site,hint] of [[browserPanel+'&signedOut',1],['https://fixture.test/?desktop=true&fresh',0]]){
   await openAi('en',690,false,'',site)
   await scan()
   assert.equal(await dlg.getByText(await label('sf_aiSignIn')).count(),hint)
   assert.equal(await dlg.locator('blockquote').count(),3)
   await check('window.batches',undefined)
 }
 }
 if(part!=='ai'){
 // A narrower search discards hidden selections, even if the user later clears the search.
 await open('zh',690)
 await page.evaluate(async()=>{
   const chats=await window.WPP.chat.list()
   const t=Math.floor(Date.now()/1000)
   chats.push({id:'701@c.us',formattedTitle:'Meta AI',t},
     {id:{_serialized:'702@lid',isBot:()=>true},formattedTitle:'Automated assistant',t})
 })
 await click('sf_find')
 const search=dlg.getByRole('searchbox')
 const startScan=dlg.getByRole('button',{name:await label('sf_start'),exact:true})
 await search.waitFor()
 assert.equal(await dlg.getByRole('checkbox').count(),5)
 assert.equal(await dlg.getByRole('checkbox',{name:/Meta AI|Automated assistant/}).count(),0)
 await screen(page,'picker-eligible')
 await dlg.getByRole('checkbox',{name:'David Chen'}).check()
 await search.fill('no-such-chat')
 assert.equal(await startScan.isDisabled(),true)
 assert.equal(await dlg.getByText('已选 0 个',{exact:true}).count(),1)
 await check('window.calls.reads',[])
 await screen(page,'picker-no-match')
 await search.clear()
 assert.equal(await dlg.getByRole('checkbox',{checked:true}).count(),0)
 await click('sf_select',dlg)
 await search.fill('  MARIA  ')
 assert.equal(await dlg.getByRole('checkbox',{checked:true}).count(),1)
 assert.equal(await dlg.getByText('已选 1 个',{exact:true}).count(),1)
 await search.clear()
 assert.equal(await dlg.getByRole('checkbox',{checked:true}).count(),1)
 await search.fill('Maria')
 await screen(page,'picker-one-match')
 await startScan.click()
 await dlg.getByText(await label('sf_results'),{exact:true}).waitFor()
 await check('window.calls',{reads:['201@c.us'],ai:0,sends:0,inserts:0})
 await page.keyboard.press('Escape')

 for(const [lang,width,dark] of [['zh',690,false],['en',440,true],['pt',320,false],['es',690,true]]){
   await open(lang,width,dark)
   await check('window.calls.reads.length',0)
   await scan()
   await check('window.calls.ai',0)
   // The opt-out from the first run survives reloads and changes of UI language.
   await check('window.calls.reads.length',lang==='zh'?5:4)
   if(lang!=='zh')await check('window.calls.reads.includes("203@c.us")',false)
   await check('window.store.length',2)
   assert.equal(await dlg.locator('blockquote').count(),3)
   if(lang==='en'){
     const seller=dlg.locator('blockquote').filter({hasText:'I will send you the quote'}).locator('..')
     assert.match(await seller.innerText(),/Dec 18.*10:00\s*AM/i)
   }
   assert((await dlg.innerText()).includes('Rafael'))
   await check('document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth',true)
   await screen(page,lang+'-scan')
   await page.keyboard.press('Escape')
   await page.locator('h1').filter({hasText:'8'}).waitFor()
   await check('document.querySelector("#root>div").scrollWidth <= innerWidth',true)
   await screen(page,lang+'-today')
 }
 // A waiting chat becomes a normal to-do only after confirmation, once, and stays in the list.
 for(const [lang,width,dark] of [['zh',690,false],['en',440,true],['pt',320,false],['es',690,true]]){
   await open(lang,width,dark)
   if(width===320)await page.evaluate(()=>{const list=window.wa.getWaitingChats;window.wa.getWaitingChats=async()=>(await list()).map((c,i)=>i?c:{...c,name:'EmpresaInternacionalDeFornecimento'.repeat(4)})})
   const add=page.getByRole('button',{name:await page.evaluate(()=>window.t('todayAddTodoAria',{name:'Lucas Silva'})),exact:true})
   await add.focus();await page.keyboard.press('Enter')
   await dlg.waitFor({state:'visible'})
   await check('document.activeElement.tagName','INPUT')
   await check('document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth',true)
   await screen(page,lang+'-waiting-todo')
   await page.keyboard.press('Escape')
   await dlg.waitFor({state:'hidden'})
   assert(await add.evaluate(el=>el===document.activeElement),'focus returns to the row')
   await check('window.store.length',2)
   await add.click()
   await dlg.locator('input').first().fill('Check blue stock')
   await dlg.locator('input[type=datetime-local]').fill('2026-12-18T16:30')
   await dlg.getByRole('button',{name:await label('sf_save'),exact:true}).dblclick()
   await dlg.waitFor({state:'hidden'})
   await page.getByText(await label('todayTodoAdded'),{exact:true}).waitFor({state:'attached'})
   assert.equal(await page.evaluate(()=>document.activeElement.title),await label('todayOpenChat'),'focus stays in the row')
   await page.getByRole('status').filter({hasText:await label('sf_saved')}).waitFor()
   assert.equal(await add.count(),0)
   await check('window.store.length',3)
   await check('[window.store[2].title,window.store[2].contactIds,window.store[2].autoExecute,window.store[2].dueDate.toISOString()]',
     ['Check blue stock',['501@c.us'],false,'2026-12-18T08:30:00.000Z'])
   await page.getByText('Check blue stock',{exact:true}).waitFor()
   assert.equal(await page.getByText('Lucas Silva',{exact:true}).count(),1)
   await check('document.querySelector("#root>div").scrollWidth <= innerWidth',true)
   await check('window.calls',{reads:[],ai:0,sends:0,inserts:0})
   await screen(page,lang+'-waiting-added')
 }
 for(const deny of ['page','create','']){
   await open('en',690,false,false,deny)
   await page.getByText('Lucas Silva',{exact:true}).waitFor()
   assert.equal(await page.getByRole('button',{name:'Add a to-do for Lucas Silva'}).count(),deny?0:1,'add to-do with denied '+deny)
 }
 await open('en',690)
 await page.evaluate(()=>window.delay=180)
 await click('sf_find');await click('sf_select');await click('sf_start');await click('sf_cancel')
 await page.waitForTimeout(230)
 await check('window.calls.reads.length',1)
 await page.evaluate(()=>window.delay=0)
 await scan()
 await click('sf_remind',dlg)
 await page.locator('input[type=datetime-local]').fill('2026-12-18T14:00')
 await click('sf_save',dlg)
 await dlg.waitFor({state:'hidden'})
 await check('window.store[2].autoExecute',false)
 await check('window.store[2].messageId','2')
 await scan();assert.equal(await dlg.locator('blockquote').count(),2)
 await page.keyboard.press('Escape')
 await click('sf_ignore')
 await clickByPrefix('sf_ignored')
 await click('sf_restore')
 async function clickByPrefix(key){await page.getByRole('button',{name:new RegExp('^'+await label(key))}).first().click()}
 await page.getByRole('button',{name:/John Smith/}).first().click()
 await click('sf_ai',dlg);await click('sf_generate',dlg)
 await dlg.locator('textarea').fill('Edited draft')
 await screen(page,'draft')
 await page.evaluate(()=>document.querySelector('[contenteditable]').textContent='Do not overwrite')
 await click('sf_insert',dlg)
 await dlg.getByText(await label('sf_occupied')).waitFor()
 await check('window.calls.inserts',0)
 await page.evaluate(()=>document.querySelector('[contenteditable]').textContent='')
 await click('sf_insert',dlg)
 await dlg.waitFor({state:'hidden'})
 await check('document.querySelector("[contenteditable]").textContent','Edited draft')
 await check('window.calls.sends',0)
 await check('window.calls.ai',1)
 await check('window.store.length',3)
 await page.getByRole('button',{name:/John Smith/}).first().click()
 await click('sf_ai',dlg)
 await page.evaluate(()=>window.inputs[2].push({id:{_serialized:'late',fromMe:false},body:'Stop messaging me',type:'chat',t:Math.floor(Date.now()/1000)}))
 await click('sf_insert',dlg)
 await dlg.getByText(await label('sf_stale')).first().waitFor()
 await check('window.calls.inserts',1)
 await page.keyboard.press('Escape')
 await clickByPrefix('sf_oldDrafts')
 await check('document.querySelector("dialog textarea").value','Edited draft')
 await check('document.querySelector("dialog textarea").readOnly',true)
 await page.keyboard.press('Escape')
 await click('sf_find')
 await dlg.waitFor({state:"visible"})
 await check("document.querySelector('dialog').innerText.includes('John Smith')",false)
 await page.keyboard.press('Escape')
 await page.getByRole('button',{name:/Maria Lopez/}).first().click()
 await click('sf_remind',dlg)
 await page.locator('input[type=datetime-local]').fill('2026-12-18T15:00')
 await click('sf_save',dlg)
 await dlg.waitFor({state:'hidden'})
 await check('window.store.length',4)
 await page.evaluate(()=>window.inputs[1].push({id:{_serialized:'rescheduled',fromMe:false},body:'Mejor el lunes.',type:'chat',t:Math.floor(Date.now()/1000)}))
 await scan()
 await click('sf_reschedule',dlg)
 await page.locator('input[type=datetime-local]').fill('2026-12-21T10:00')
 await click('sf_reschedule',dlg)
 await dlg.waitFor({state:'hidden'})
 await check('window.store.length',4)
 await check('window.store[3].messageId','rescheduled')
 await check("window.store[3].dueDate.getDate()",21)
 await page.evaluate(()=>{window.generation=2;window.dispatchEvent(new Event('auth:session-changed'))})
 await check('document.body.innerText.includes("John Smith")',false)
 await open('en',440,true)
 await page.evaluate(()=>window.quota=true)
 await scan()
 await click('sf_ai',dlg);await click('sf_generate',dlg)
 await page.getByText(await label('sf_quota')).waitFor()
 await check('window.calls.ai',1)
 await check('window.calls.inserts',0)
 await check('window.calls.sends',0)
 await check('JSON.stringify(localStorage).includes("I will send")',false)
 await open('en',690)
 await page.evaluate(()=>{
   window.inputs[0]=[{id:{_serialized:'greeting',fromMe:false},type:'chat',body:'Thanks!',t:Math.floor(Date.now()/1000)}]
 })
 await click('sf_find')
 await dlg.getByRole('checkbox').first().check()
 await click('sf_start')
 await dlg.getByText(await label('sf_none')).waitFor()
 await check('window.calls.reads.length',1)
 await page.keyboard.press('Escape')
 await check('window.calls.ai',0)
 await click('sf_find')
 await dlg.getByRole('checkbox').nth(1).check()
 await click('sf_start')
 await click('sf_done',dlg)
 await page.keyboard.press('Escape')
 await page.locator('h1').filter({hasText:'5'}).waitFor()
 await check('window.calls.sends',0)
 await check('window.store.length',2)
 // Reproduce the Dev findings with the same customer messages in both queues.
 await page.evaluate(()=>localStorage.clear())
 await open('zh',690,false,true)
 await check('window.calls.reads.length',0)
 const waiting=page.locator('section').filter({has:page.getByRole('heading',{name:await label('todayWaitingTitle')})})
 assert(!(await waiting.innerText()).includes('Maria Lopez'))
 assert(!(await waiting.innerText()).includes('Sofia Ruiz'))
 assert((await waiting.innerText()).includes('Rafael Costa'))
 await scan()
 const futureRow=dlg.locator('blockquote').filter({hasText:'lunes'}).locator('../..')
 assert.equal(await futureRow.getByRole('button',{name:await label('sf_ai')}).count(),0)
 assert.equal(await futureRow.getByRole('button',{name:await label('todayOpenChat')}).count(),0)
 await screen(page,'upcoming-scan')
 await page.keyboard.press('Escape')
 await page.locator('h1').filter({hasText:'5'}).waitFor()
 assert(!(await waiting.innerText()).includes('Sofia Ruiz'))
 await page.locator('summary').filter({hasText:await label('sf_stopped')}).click()
 await page.getByText('Sofia Ruiz',{exact:true}).waitFor()
 await screen(page,'upcoming-today')
 await click('sf_reviewTime')
 assert.equal(await dlg.getByRole('button',{name:await label('sf_ai')}).count(),0)
 await click('sf_reviewTime',dlg)
 await check('document.querySelector("input[type=datetime-local]").min','2026-12-21T10:30')
 await click('sf_save',dlg)
 await dlg.waitFor({state:'hidden'})
 await page.getByText(await label('sf_planned')).waitFor()
 await check('window.store.length',3)
 await check('window.calls.ai',0)
 await check('window.calls.inserts',0)
 await check('window.calls.sends',0)
 await page.locator('h1').filter({hasText:'5'}).waitFor()
 // Simulate waking at the previously confirmed time without a new scan.
 await page.clock.setFixedTime(new Date('2026-12-21T02:30:00Z'))
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
 await page.locator('h1').filter({hasText:'6'}).waitFor()
 assert.equal(await page.getByText(await label('sf_planned')).count(),0)
 await check('window.calls.ai',0)
 await check('window.store.length',3)
 async function scanOne(name) {
   await click('sf_find')
   await dlg.getByRole('checkbox',{name}).check()
   await click('sf_start')
   await dlg.getByText(await label('sf_results'),{exact:true}).waitFor()
 }

 // The original message was sent yesterday. Test decisions at 10:30 local today.
 const morning = new Date('2026-12-18T02:30:00Z')
 for (const [name,body,held,due] of [
   ['two-days','请明天或后天再联系我','sf_confirmTime'],
   ['named-zone','Call me tomorrow at 9 am London time.','sf_confirmTime'],
   ['bare-zone','Call me tomorrow at 4 pm London.','sf_confirmTime'],
   ['unresolved-hour','Llámame mañana a la una.','sf_confirmTime'],
   ['partial-clock','明天下午两点半左右再联系我','sf_confirmTime'],
   ['compact-pm','Please call me tomorrow at 4pm.','sf_upcoming','16:00'],
   ['spaced-pm','Please call me tomorrow at 4 pm.','sf_upcoming','16:00'],
   ['half-hour','请明天下午两点半再联系我','sf_upcoming','14:30'],
   ['preference-tomorrow','还是明天下午三点联系我','sf_upcoming','15:00'],
   ['preference-choice','明天下午三点还是四点联系我？','sf_confirmTime'],
   ['portuguese-clock','Me chama amanhã às 16h30.','sf_upcoming','16:30'],
   ['noon','Call me tomorrow at noon.','sf_upcoming','12:00'],
 ]) {
   await page.clock.setFixedTime(morning)
   await page.evaluate(()=>localStorage.clear())
   await open('zh',690)
   await page.evaluate(text=>{
     Object.assign(window.inputs[1][0],{body:text,t:Math.floor(Date.now()/1000)-86400})
     window.active=1
   },body)
   await scanOne('Maria Lopez')
   assert((await dlg.innerText()).includes(await label(held)))
   for (const key of ['sf_ai','sf_generate','sf_insert']) {
     assert.equal(await dlg.getByRole('button',{name:await label(key),exact:true}).count(),0)
   }
   await screen(page,name)
   await page.keyboard.press('Escape')
   await page.locator('h1').filter({hasText:'5'}).waitFor()
   await page.getByRole('heading',{name:new RegExp(await label(held))}).waitFor()
   await click('sf_reviewTime')
   await click('sf_reviewTime',dlg)
   const input=dlg.locator('input[type=datetime-local]')
   await check('document.querySelector("input[type=datetime-local]").value',due?'2026-12-18T'+due:'')
   if (due) assert.equal(await input.getAttribute('min'),'2026-12-18T'+due)
   else assert(await dlg.getByRole('button',{name:await label('sf_save')}).isDisabled())
   await page.keyboard.press('Escape')
   const advance=async ms=>{
     await page.clock.setFixedTime(new Date(ms))
     await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
   }
   const boundary=Date.parse('2026-12-18T'+(due||'23:59')+':00+08:00')
   const reply=page.getByRole('button',{name:await label('sf_ai'),exact:true})
   await advance(boundary-60000)
   await page.locator('h1').filter({hasText:'5'}).waitFor()
   assert.equal(await reply.count(),0)
   await advance(boundary)
   await page.locator('h1').filter({hasText:due?'6':'5'}).waitFor()
   assert.equal(await reply.count(),due?1:0)
   if (!due) await page.getByRole('heading',{name:new RegExp(await label(held))}).waitFor()
   if (name==='half-hour') await screen(page,'half-hour-due')
   await check('window.calls.ai + window.calls.inserts + window.calls.sends',0)
 }

 // The correction is a separate customer message. Never reuse the due 09:00 request.
 for (const [key,initial,update,when] of [
   ['vague-zh','请明天上午九点联系我','换个时间吧。',''],
   ['vague-en','Call me tomorrow at 9am.',"Let's do it some other time.",''],
   ['en-zone','Call me tomorrow at 9am.','Actually, tomorrow at 2pm London time.',''],
   ['en-later','Call me tomorrow at 9am.','Actually, tomorrow at 5pm.','17:00'],
   ['zh-later','请明天上午九点联系我','换到明天下午两点半吧。','14:30'],
   ['zh-agenda','请明天上午九点联系我','换到明天下午两点半吧，到时聊报价。','14:30'],
   ['monday','请明天上午九点联系我','那还是周一下午三点吧。','2026-12-21T15:00'],
   ['choice','请明天上午九点联系我','明天还是周一下午三点？',''],
   ['wednesday','请明天上午九点联系我','我们还是周三上午十点联系。','2026-12-23T10:00'],
   ['topic-first','Call me tomorrow at 9am.','Can we reschedule the quote call to Monday at 5pm?',''],
   ['uncertain','Call me tomorrow at 9am.','Would Friday afternoon work for you?',''],
   ['en-agenda','Call me tomorrow at 9am.','Actually, move it to tomorrow at 5pm to discuss the quote.','17:00'],
   ['en-agenda-zone','Call me tomorrow at 9am.','Move it to tomorrow at 5pm London time to discuss the quote.',''],
   ['pt-later','Me chama amanhã às 09:00.','Pode ser amanhã às 16h30?','16:30'],
 ]) {
   await page.clock.setFixedTime(morning)
   await page.evaluate(()=>localStorage.clear())
   await open('zh',690)
   await page.evaluate(([first,last])=>{
     const t=Math.floor(Date.now()/1000)-86400
     Object.assign(window.inputs[1][0],{body:first,t})
     window.inputs[1].push({id:{_serialized:'change',fromMe:false},body:last,type:'chat',t:t+60})
     window.active=1
   },[initial,update])
   await scanOne('Maria Lopez')
   assert.equal(await dlg.locator('blockquote span[dir=auto]').innerText(),update)
   assert.equal(await dlg.getByRole('button',{name:await label('sf_ai')}).count(),0)
   await screen(page,'change-'+key)
   await click('sf_reviewTime',dlg)
   const local=when && (when.includes('T') ? when : '2026-12-18T'+when)
   await check('document.querySelector("input[type=datetime-local]").value',local)
   if(!local) assert(await dlg.getByRole('button',{name:await label('sf_save')}).isDisabled())
   await page.keyboard.press('Escape')
   await page.locator('h1').filter({hasText:'5'}).waitFor()
   if(local){
     const ms=Date.parse(local+':00+08:00')
     await page.clock.setFixedTime(new Date(ms-60000))
     await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
     await page.locator('h1').filter({hasText:'5'}).waitFor()
     assert.equal(await page.getByRole('button',{name:await label('sf_ai'),exact:true}).count(),0)
     await page.clock.setFixedTime(new Date(ms))
     await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
     await page.locator('h1').filter({hasText:'6'}).waitFor()
     await page.getByRole('button',{name:await label('sf_ai'),exact:true}).waitFor()
   }
   await check('window.calls.ai + window.calls.inserts + window.calls.sends',0)
   await check('window.store.length',2)
 }

 // Keep one linked reminder and reject a draft opened before the customer changed the time.
 await page.clock.setFixedTime(morning)
 await page.evaluate(()=>localStorage.clear())
 await open('zh',690)
 await page.evaluate(()=>{
   Object.assign(window.inputs[1][0],{body:'请今天上午11点联系我',t:Math.floor(Date.now()/1000)-60})
   window.active=1
 })
 await scanOne('Maria Lopez')
 await click('sf_reviewTime',dlg)
 await click('sf_save',dlg)
 await dlg.waitFor({state:'hidden'})
 await page.getByText(await label('sf_planned')).waitFor()
 const savedId=await page.evaluate(()=>window.store[2].id)
 await page.clock.setFixedTime(new Date('2026-12-18T03:00:00Z'))
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
 await page.getByRole('button',{name:/^Maria Lopez · /}).click()
 await click('sf_ai',dlg)
 await click('sf_generate',dlg)
 await dlg.locator('textarea').fill('Earlier appointment')
 await page.evaluate(()=>window.inputs[1].push({
   id:{_serialized:'updated-time',fromMe:false},type:'chat',body:'明天还是周一下午三点？',t:Math.floor(Date.now()/1000)
 }))
 await click('sf_insert',dlg)
 await dlg.getByText(await label('sf_stale')).first().waitFor()
 await check('window.calls.inserts',0)
 await page.locator('h1').filter({hasText:'5'}).waitFor()
 await page.keyboard.press('Escape')
 await scanOne('Maria Lopez')
 await page.locator('h1').filter({hasText:'5'}).waitFor()
 await dlg.getByText('明天还是周一下午三点？',{exact:true}).waitFor()
 assert.equal(await dlg.getByRole('button',{name:await label('sf_ai')}).count(),0)
 await check('window.store[2].messageId','3')
 await screen(page,'pending-replacement')
 await page.keyboard.press('Escape')
 await page.evaluate(()=>window.inputs[1].push({
   id:{_serialized:'confirmed-time',fromMe:false},type:'chat',body:'换到今天下午两点半吧，到时聊报价。',t:Math.floor(Date.now()/1000)+1
 }))
 await scanOne('Maria Lopez')
 await page.locator('h1').filter({hasText:'5'}).waitFor()
 await check('window.store[2].messageId','3')
 await click('sf_reschedule',dlg)
 await check('document.querySelector("input[type=datetime-local]").value','2026-12-18T14:30')
 await screen(page,'change-saved-reminder')
 await click('sf_reschedule',dlg)
 await dlg.waitFor({state:'hidden'})
 await page.getByText(await label('sf_planned')).waitFor()
 await check('window.store.length',3)
 await check('window.store[2].id',savedId)
 await check('window.store[2].messageId','confirmed-time')
 await check('window.store[2].dueDate.toISOString()','2026-12-18T06:30:00.000Z')
 await check('window.calls.ai',1)
 await check('window.calls.inserts + window.calls.sends',0)

 // Simulate a full panel reload, retaining the saved tasks and account flags.
 // The waiting fixture omits Maria after the read acknowledgement.
 async function reloadWithTasks(){
   const copy=await page.evaluate(()=>JSON.stringify([window.inputs,window.store]))
   await page.reload()
   await page.evaluate(setup)
   await page.evaluate(data=>{
     const [inputs,store]=JSON.parse(data)
     window.inputs.splice(0,window.inputs.length,...inputs)
     window.store.splice(0,window.store.length,...store.map(t=>({...t,dueDate:new Date(t.dueDate)})))
   },copy)
   if(builtHost)await page.addScriptTag({path:resolve('dist/content/wa-inject.js')})
   await page.addScriptTag({content:script})
   await page.locator('h1').filter({hasText:'5'}).waitFor()
   await check('window.calls.reads.length',0)
 }

 for(const body of ['换个时间吧。','换到今天下午两点半吧。']){
   await page.clock.setFixedTime(morning)
   await page.evaluate(()=>localStorage.clear())
   await open('zh',690)
   await page.evaluate(()=>{
     Object.assign(window.inputs[1][0],{body:'请今天上午十一点联系我',t:Math.floor(Date.now()/1000)-60})
   })
   await scanOne('Maria Lopez')
   await click('sf_reviewTime',dlg)
   await click('sf_save',dlg)
   await dlg.waitFor({state:'hidden'})
   await page.getByText(await label('sf_planned')).waitFor()
   const originalId=await page.evaluate(()=>window.store[2].id)
   await page.clock.setFixedTime(new Date('2026-12-18T03:02:00Z'))
   await page.evaluate(text=>{
     const t=Math.floor(Date.now()/1000)
     window.inputs[1].push(
       {id:{_serialized:'replacement',fromMe:false},type:'chat',body:text,t:t-1200},
       {id:{_serialized:'ack',fromMe:false},type:'chat',body:'谢谢！',t})
   },body)
   await scanOne('Maria Lopez')
   assert.equal(await dlg.locator('blockquote span[dir=auto]').innerText(),body)
   await page.keyboard.press('Escape')
   const saved=await page.evaluate(()=>JSON.stringify(localStorage))
   assert(!saved.includes(body) && !saved.includes('Maria Lopez'))
   await reloadWithTasks()
   await page.getByText(await label('sf_stale')).waitFor()
   assert.equal(await page.locator('li').filter({hasText:'Maria Lopez'}).count(),0)
   assert.equal(await page.getByRole('button',{name:await label('sf_ai')}).count(),0)
   await screen(page,'reloaded-hold')
   await click('sf_scanChat')
   assert(await dlg.getByRole('checkbox',{name:'Maria Lopez'}).isChecked())
   await check('window.calls.reads.length',0)
   await click('sf_start')
   await dlg.getByText(body,{exact:true}).waitFor()
   await click('sf_reschedule',dlg)
   await page.locator('input[type=datetime-local]').fill('2026-12-18T14:30')
   await click('sf_reschedule',dlg)
   await dlg.waitFor({state:'hidden'})
   await page.getByText(await label('sf_planned')).waitFor()
   await check('window.store.length',3)
   await check('window.store[2].id',originalId)
   await check('window.store[2].messageId','replacement')
   await check('JSON.stringify(localStorage).includes("supersededAt")',false)
   await reloadWithTasks()
   await page.getByText(await label('sf_planned')).waitFor()
   await page.clock.setFixedTime(new Date('2026-12-18T06:30:00Z'))
   await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
   await page.locator('h1').filter({hasText:'6'}).waitFor()
   assert.equal(await page.locator('li').filter({hasText:'Maria Lopez'}).count(),1)
   await check('window.calls.ai + window.calls.inserts + window.calls.sends',0)
 }

 // An outstanding seller promise can be acted on even without a promised time.
 await page.clock.setFixedTime(morning)
 await open('zh',690)
 await page.evaluate(()=>{window.inputs[0][1].body='I will send the quote.'})
 await scanOne('David Chen')
 assert((await dlg.innerText()).includes(await label('sf_noTimeSet')))
 await page.keyboard.press('Escape')
 await page.locator('h1').filter({hasText:'6'}).waitFor()
 await page.getByText(await label('sf_noTimeSet'),{exact:true}).waitFor()
 await screen(page,'undated-promise')

 // Unresolved callbacks must be review-only before confirmation, including the waiting preview.
 for(const [lang,width,body] of [
   ['zh',690,'请下周再联系我'],
   ['en',440,'Please contact me tomorrow at 4 pm my time'],
   ['es',690,'Llámame la próxima semana.'],
   ['pt',320,'Me chama na próxima semana.']
 ]){
   await page.clock.setFixedTime(new Date('2026-12-18T02:30:00Z'))
   await page.evaluate(()=>localStorage.clear())
   await open(lang,width,width<500)
   await page.evaluate(text=>{
     window.inputs[1][0].body=text
     window.inputs[1][0].t=Math.floor(Date.now()/1000)-20
     window.active=1
   },body)
   await scanOne('Maria Lopez')
   const forbidden=async root=>{
     for(const key of ['sf_ai','sf_generate','sf_insert','todayOpenChat']){
       assert.equal(await root.getByRole('button',{name:await label(key),exact:true}).count(),0,key)
     }
   }
   await forbidden(dlg)
   await screen(page,lang+'-pending-result')
   await page.keyboard.press('Escape')
   await page.locator('h1').filter({hasText:'5'}).waitFor()
   await page.getByRole('heading',{name:new RegExp(await label('sf_confirmTime'))}).waitFor()
   await forbidden(page.locator('section').first())
   await check('document.querySelector("#root>div").scrollWidth <= innerWidth',true)
   await screen(page,lang+'-pending')
   await click('sf_reviewTime')
   await forbidden(dlg)
   await click('sf_reviewTime',dlg)
   await check('document.querySelector("input[type=datetime-local]").value','')
   assert(await dlg.getByRole('button',{name:await label('sf_save')}).isDisabled())
   await screen(page,lang+'-confirm')
   await page.keyboard.press('Escape')
   await check('window.store.length',2)
   await click('sf_reviewTime')
   await click('sf_reviewTime',dlg)
   await page.locator('input[type=datetime-local]').fill('2026-12-21T10:00')
   await click('sf_save',dlg)
   await dlg.waitFor({state:'hidden'})
   await page.getByText(await label('sf_planned')).waitFor()
   await page.locator('h1').filter({hasText:'5'}).waitFor()
   await scan()
   assert.equal(await dlg.locator('blockquote').filter({hasText:body}).count(),0)
   await page.keyboard.press('Escape')
   await check('window.store.length',3)
   await check('window.calls.ai',0)
   await check('window.calls.inserts',0)
   await page.clock.setFixedTime(new Date('2026-12-21T02:00:00Z'))
   await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
   const taskButton=page.getByRole('button',{name:/^Maria Lopez · /})
   await taskButton.click()
   await click('sf_ai',dlg)
   await click('sf_generate',dlg)
   await dlg.locator('textarea').fill('Confirmed time only')
   await click('sf_insert',dlg)
   await dlg.waitFor({state:'hidden'})
   await check('window.calls.ai',1)
   await check('window.calls.inserts',1)
   await check('window.calls.sends',0)

   // A completed linked reminder stays closed when its source is scanned again.
   await page.locator('li').filter({hasText:'Maria Lopez'}).locator('button[aria-label]').click()
   await page.waitForFunction(()=>window.store[2].completed===true)
   await scanOne('Maria Lopez')
   await dlg.getByText(await label('sf_none')).waitFor()
   await page.keyboard.press('Escape')
   assert.equal(await page.getByRole('heading',{name:new RegExp(await label('sf_confirmTime'))}).count(),0)
   await check('window.store.length',3)
   await check('window.calls.ai',1)
   await check('window.calls.inserts',1)
   await check('window.calls.sends',0)
 }
 }
 assert.deepEqual(errors,[])
 console.log((part||'full')+': Today synthetic browser journey passed at 690, 440 and 320px in four locales and both themes.')
} finally {await browser.close()}
