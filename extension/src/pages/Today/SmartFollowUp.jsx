import React, { useEffect, useRef, useState } from 'react'
import { CalendarClock, Check, ChevronRight, Clock, MessageCircle, ScanLine, Sparkles, X } from 'lucide-react'
import { callbackBoundary, validTime } from '../../../content/utils/smartFollowUp'
import { useTranslation } from '../../hooks/useTranslation'
import { AiConsent, AiResults } from './AiFollowUp'

export const button = 'inline-flex min-h-8 items-center justify-center gap-1 rounded-xl border border-gray-200 px-2.5 py-1 text-xs font-medium hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-700'
export const primary = 'inline-flex min-h-8 items-center justify-center gap-1 rounded-xl bg-[#5B3BEA] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#4A2BC9] disabled:opacity-50 dark:bg-[#7C63F7]'
export const link = 'text-xs font-medium text-[#4A2BC9] hover:underline disabled:opacity-50 dark:text-[#B9A8FF]'
export const muted = 'text-xs leading-5 text-gray-500 dark:text-gray-400'
export const field = 'mt-1 block w-full min-w-0 rounded-lg border border-gray-300 bg-white p-2 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100'

export function format(date, language, dateOnly = false) {
  const day = { month:'short', day:'numeric' }
  return new Date(date).toLocaleString(language, dateOnly ? day : { ...day, hour:'2-digit', minute:'2-digit' })
}

export const localInput = time => {
  const date = new Date(time)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

function followUpTime(item, language, t, confirmation) {
  const due = confirmation?.due ?? item.due
  if (!validTime(due)) return t(item.kind === 'callback' ? 'sf_confirmTime' : 'sf_noTimeSet')
  return format(due, language, !confirmation && item.dateOnly)
}

export function Evidence({ item, model }) {
  const { t, currentLanguage } = useTranslation()
  return <div className="min-w-0">
    <h3 className="break-words font-semibold">{item.name}</h3>
    <div className={muted}>{t('sf_' + item.kind)} · {followUpTime(item, currentLanguage, t, model.confirmation(item))}</div>
    <blockquote className="my-2 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-lg border-l-2 border-[#B9A8FF] bg-[#FAF9FF] p-2.5 text-sm dark:bg-gray-900">
      <span className={'block ' + muted}>{item.mine ? t('sf_me') : item.name} · {format(item.at, currentLanguage)}</span>
      <span dir="auto">{item.text}</span>
    </blockquote>
  </div>
}

function matchingChats(chats, query) {
  const term = query.trim().toLowerCase()
  return chats.filter(chat => chat.name.toLowerCase().includes(term))
}

function Picker({ model }) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState(() => new Set(model.panel.initialSelection))
  const [query, setQuery] = useState('')
  const { chats, unavailable } = model.panel
  const filtered = matchingChats(chats, query)
  const selection = filtered.filter(chat => selected.has(chat.chatId))
  function search(value) {
    setQuery(value)
    // Discard hidden choices so clearing a search cannot silently reselect them.
    const visible = matchingChats(chats, value)
    setSelected(previous => new Set(visible.filter(c => previous.has(c.chatId)).map(c => c.chatId)))
  }
  function toggle(id, checked) {
    setSelected(previous => {
      const next = new Set(previous)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }
  const notes = <>
    {unavailable.length > 0 && <p className={'mt-2 break-words ' + muted}>{t('sf_notScannable')} {unavailable.join(', ')}</p>}
    {model.access === 'signIn' && <p className={'mt-2 ' + muted}>{t('sf_aiSignIn')}</p>}
  </>
  if (!chats.length) return <><p>{t('sf_noChats')}</p>{notes}</>
  return <>
    <p className={muted}>{t('sf_scope')}</p>
    {notes}
    <input className={field} type="search" placeholder={t('sf_search')} aria-label={t('sf_search')} value={query} onChange={e=>search(e.target.value)}/>
    <div className="my-2 flex items-center justify-between gap-2">
      <span className={muted}>{t('sf_selected', { count:selection.length })}</span>
      <button className={link} disabled={!filtered.length} onClick={()=>setSelected(new Set(selection.length ? [] : filtered.map(c=>c.chatId)))}>{t(selection.length ? 'sf_clear' : 'sf_select')}</button>
    </div>
    <div className="max-h-[40vh] overflow-y-auto">
      {filtered.map(chat=><label key={chat.chatId} className="flex cursor-pointer items-center gap-2 border-t border-gray-100 py-2 dark:border-gray-700">
        <input type="checkbox" className="h-4 w-4 flex-none accent-[#5B3BEA]" checked={selected.has(chat.chatId)}
          onChange={e=>toggle(chat.chatId,e.target.checked)}/>
        <span className="min-w-0 break-words">{chat.name}</span>
      </label>)}
      {!filtered.length && <span className={muted}>{t('sf_noChats')}</span>}
    </div>
    {model.access === 'ready' && selection.length > 0 && <p className={'mt-3 ' + muted}>
      {t('sf_pickerCost', { count: selection.length, credits: model.maxCredits(selection.length) })}
    </p>}
    <button className={'mt-3 w-full ' + primary} disabled={!selection.length || model.busy}
      onClick={()=>model.scan(selection)}>{t('sf_start')}</button>
  </>
}

function Reminder({ model }) {
  const { t } = useTranslation()
  const { item, task } = model.panel
  const [title,setTitle] = useState(task?.title || t('sf_task', {name:item.name, action:t('sf_'+item.kind)}))
  const pending = model.holdFor(item) === 'confirmTime'
  const suggested = !pending && item.due && item.due > Date.now() ? localInput(item.due) : ''
  const [when,setWhen] = useState(suggested)
  const earliest = Math.max(Date.now(), callbackBoundary(item) ?? 0)
  return <form onSubmit={e=>{
    e.preventDefault()
    if (title.trim() && when && model.canSave(item)) model.save(item,title,new Date(when),task)
  }}>
    <Evidence model={model} item={item}/>
    <label className="mt-3 block">{t('sf_title')}<input className={field} required maxLength={150} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <label className="mt-3 block">{t('sf_time')} · {Intl.DateTimeFormat().resolvedOptions().timeZone}
      <input className={field} required type="datetime-local" min={localInput(earliest)} value={when} onChange={e=>setWhen(e.target.value)}/>
    </label>
    {pending ? <p className={muted}>{t('sf_pendingHint')}</p> : <div className="mt-2 flex flex-wrap gap-3">
      {[1,24].filter(hours=>Date.now()+hours*3600000>=earliest).map(hours=><button key={hours} className={link} type="button" onClick={()=>setWhen(localInput(Date.now()+hours*3600000))}>{t('sf_later',{count:hours})}</button>)}
    </div>}
    <p className={'my-3 '+ muted}>{t('sf_taskHelp')}</p>
    <button className={primary} disabled={model.busy || !title.trim() || !when || !!model.invalid[item.chatId] || !model.canSave(item)}>{t(task?'sf_reschedule':'sf_save')}</button>
  </form>
}

function Actions({model,item}) {
  const {t} = useTranslation()
  const task = model.taskFor(item)
  const disabled = model.busy || !!model.invalid[item.chatId]
  if (model.isStopped(item.chatId)) return <p className={muted}>{t('sf_blocked')}</p>
  const hold = model.holdFor(item)
  if (hold) return <div className="flex flex-wrap items-center gap-2">
    <span className={muted}>{t(hold==='confirmTime'?'sf_pendingHint':'sf_upcoming')}</span>
    {model.canSave(item) && <button className={button} disabled={disabled} onClick={()=>model.edit(item)}>
      <Clock size={14}/>{t(task?'sf_reschedule':'sf_reviewTime')}
    </button>}
    {!task && <button className={link} onClick={()=>model.dismiss(item,'ignored')}>{t('sf_ignore')}</button>}
  </div>
  return <div className="flex flex-wrap items-center gap-2">
    <button className={button} onClick={()=>model.open(item)} disabled={model.busy||!model.canContact(item)}><MessageCircle size={14}/>{t('todayOpenChat')}</button>
    {model.canAI && <button className={primary} disabled={disabled} onClick={()=>model.ai(item)}><Sparkles size={14}/>{t('sf_ai')}</button>}
    {model.canSave(item) && <button className={button} disabled={disabled} onClick={()=>model.edit(item)}><Clock size={14}/>{t(task?'sf_reschedule':'sf_remind')}</button>}
    {!task && <>
      <button className={button} onClick={()=>model.dismiss(item,'handled')}><Check size={14}/>{t('sf_done')}</button>
      <button className={link} onClick={()=>model.dismiss(item,'ignored')}>{t('sf_ignore')}</button>
    </>}
  </div>
}

function Draft({model}) {
  const { t } = useTranslation()
  const { item } = model.panel
  const draft = model.draft(item)
  const stale = !model.canContact(item) || (draft && draft.revision !== item.revision)
  return <>
    <Evidence model={model} item={item}/>
    <p className={'my-3 '+muted}>{t('sf_aiHelp')}</p>
    {draft && <label>{t('sf_draft')}
      <textarea className={field} rows={5} value={draft.text} readOnly={!!stale}
        onChange={e=>model.setDraft(item,e.target.value)}/>
    </label>}
    {stale && <p role="alert" className="my-2 text-xs">{t('sf_stale')}</p>}
    <div className="mt-3 flex flex-wrap gap-2">
      {!draft || (draft.revision !== item.revision && !model.invalid[item.chatId])
        ? <button className={primary} disabled={model.busy||!model.canAI||!model.canContact(item)} onClick={()=>model.generate(item)}>{t(model.busy?'sf_busy':'sf_generate')}</button>
        : <button className={primary} disabled={model.busy||!!stale||!draft.text.trim()||!model.canAI} onClick={()=>model.insert(item)}>{t('sf_insert')}</button>}
      <button className={button} disabled={model.busy||!model.canContact(item)} onClick={()=>model.open(item)}>{t('todayOpenChat')}</button>
    </div>
  </>
}

function FollowUpDialog({model}) {
  const {t} = useTranslation()
  const ref=useRef(null)
  const {panel,progress,busy,note}=model
  useEffect(()=>{
    const dialog=ref.current
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  const mode=panel.mode
  const found=panel.found?.filter(model.isVisible) || []
  const locked=busy && !progress
  return <dialog ref={ref} aria-labelledby="sf-heading"
    className="m-auto max-h-[90vh] w-[92%] max-w-[460px] overflow-auto rounded-2xl bg-white p-5 text-sm text-[#16132B] shadow-xl backdrop:bg-black/35 dark:bg-gray-800 dark:text-gray-100"
    onCancel={e=>{e.preventDefault();if(!locked)model.close()}}>
    <header className="mb-3 flex items-center justify-between gap-3">
      <h2 id="sf-heading" className="text-lg font-semibold">{t('sf_'+mode)}</h2>
      <button className={button} aria-label={t('sf_close')} disabled={locked} onClick={model.close}><X size={16}/></button>
    </header>
    {note && <p className="mb-3 rounded-lg bg-gray-100 p-2 text-xs dark:bg-gray-700" role="alert">{t('sf_'+note)}</p>}
    {progress ? <div role="status">
      <p>{t(progress.stopping ? 'sf_aiStopping' : progress.ai ? 'sf_aiProgress' : 'sf_progress',progress)}</p>
      <progress className="my-4 w-full accent-[#5B3BEA]" value={progress.ai ? progress.count - 1 : progress.count} max={progress.total}/>
      <button className={button} disabled={progress.stopping} onClick={model.close}>{t(progress.ai ? 'sf_aiStop' : 'sf_cancel')}</button>
    </div> : <>
      {mode==='oldDrafts' && model.oldDrafts.map(draft=><div key={draft.revision} className="mb-4">
        <b>{draft.name}</b>
        <p className={muted}>{t('sf_stale')}</p>
        <textarea className={field} aria-label={draft.name} readOnly rows={4} value={draft.text}/>
      </div>)}
      {mode==='choose' && <Picker model={model}/>}
      {mode==='consent' && <AiConsent model={model}/>}
      {mode==='results' && panel.ai && <AiResults model={model}/>}
      {mode==='results' && !panel.ai && <>
        <p className={muted}>{t('sf_summary',{count:panel.total - panel.errors.length, total:panel.total})}</p>
        {panel.errors.length>0 && <p className="my-2 break-words text-xs text-[#B42318] dark:text-red-300">{t('sf_failed')} {panel.errors.join(', ')}</p>}
        {panel.signIn && <p className={'my-2 '+muted}>{t('sf_aiSignIn')}</p>}
        {!found.length && panel.total>panel.errors.length && <p className="mt-3">{t('sf_none')}</p>}
        {found.map(item=><div className="space-y-3 border-t border-gray-200 py-3 dark:border-gray-700" key={item.id}>
          <Evidence model={model} item={item}/><Actions item={item} model={model}/>
        </div>)}
      </>}
      {mode==='detail' && <>
        <Evidence model={model} item={panel.item}/>
        {model.invalid[panel.item.chatId] && <p>{t('sf_stale')}</p>}
        <Actions model={model} item={panel.item}/>
      </>}
      {mode==='edit' && <Reminder model={model}/>}
      {mode==='ai' && <Draft model={model}/>}
      {mode==='ignored' && model.ignored.map(item=><div key={item.id} className="pb-3"><Evidence model={model} item={item}/>
        <button className={button} onClick={()=>model.restore(item)}>{t('sf_restore')}</button></div>)}
    </>}
  </dialog>
}

export function SmartFollowUp({model,openChat}) {
  const {t,currentLanguage}=useTranslation()
  const {active,pendingTime,upcoming,stopped,ignored,panel,busy,note}=model
  return <section className="rounded-2xl border border-[#DDD5FF] bg-white px-4 py-3 text-[#16132B] dark:border-[#55418E] dark:bg-gray-800 dark:text-gray-100">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold">
        <Sparkles size={18} className="text-[#5B3BEA] dark:text-[#B9A8FF]"/>{t('sf_heading')}
        {active.length>0 && <span className="rounded-full bg-[#F3F0FF] px-2 text-xs text-[#4A2BC9]">{active.length}</span>}
      </h2>
      <button className={primary} disabled={busy} onClick={()=>model.choose()}><ScanLine size={16}/>{t(busy&&!panel?'sf_busy':'sf_find')}</button>
    </header>
    {!panel && note && <p role="status" className={'mt-2 '+muted}>{t('sf_'+note)}</p>}
    {!active.length&&!pendingTime.length&&!upcoming.length&&!note && <p className={'mt-2 '+muted}>{t('sf_intro')}</p>}
    {active.map(item=><div key={item.id} className="mt-2 flex flex-wrap items-center gap-2 border-t border-gray-100 pt-2 dark:border-gray-700">
      <button onClick={()=>model.show(item)} className="min-w-0 flex-[1_1_180px] text-left text-sm">
        <span className="flex items-center gap-2">
          <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-[#F3F0FF] font-semibold text-[#4A2BC9] dark:bg-[#42346B] dark:text-[#D6CEFF]" aria-hidden="true">{Array.from(item.name)[0]}</span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2">
              <b className="truncate">{item.name}</b>
              <span className={item.kind==='promise' && item.exact && item.due<Date.now() ? 'text-xs text-[#B42318] dark:text-red-300' : muted}>
                {followUpTime(item, currentLanguage, t)}
              </span>
              <ChevronRight size={14}/>
            </span>
            <span className="block text-[13px]">{t('sf_'+item.kind)}</span>
            <span dir="auto" className={'block truncate '+muted}>{item.text}</span>
          </span>
        </span>
      </button>
      <div className="flex flex-wrap items-center gap-2">
        {item.kind==='promise'||!model.canAI
          ? <button className={button} onClick={()=>model.open(item)} disabled={busy}>{t('todayOpenChat')}</button>
          : <button className={button+' bg-[#F3F0FF] text-[#4A2BC9] dark:bg-[#42346B] dark:text-[#D6CEFF]'} onClick={()=>model.ai(item)} disabled={busy}><Sparkles size={14}/>{t('sf_ai')}</button>}
        {model.canSave(item)&&<button className={button} onClick={()=>model.edit(item)}>{t(model.taskFor(item)?'sf_reschedule':'sf_remind')}</button>}
        {!model.taskFor(item)&&<button className={link} onClick={()=>model.dismiss(item,'ignored')}>{t('sf_ignore')}</button>}
      </div>
    </div>)}
    {pendingTime.length>0 && <div className="mt-3 border-t border-gray-100 pt-2 dark:border-gray-700">
      <h3 className="text-sm font-medium">{t('sf_confirmTime')} · {pendingTime.length}</h3>
      {pendingTime.map(item=><div key={item.id} className="mt-2 flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-[1_1_160px]">
          <div className="truncate text-sm">{item.name}</div>
          <span dir="auto" className={item.needsScan ? muted : 'block truncate '+muted}>
            {item.needsScan ? t('sf_stale') : item.text}
          </span>
        </div>
        <button className={button} disabled={busy}
          onClick={()=>item.preview ? model.choose([item]) : model.show(item)}>
          <CalendarClock size={14}/>{t(item.preview?'sf_scanChat':'sf_reviewTime')}
        </button>
      </div>)}
    </div>}
    {upcoming.length>0 && <div className="mt-3 border-t border-gray-100 pt-2 dark:border-gray-700">
      <h3 className="text-sm font-medium">{t('sf_upcoming')} · {upcoming.length}</h3>
      {upcoming.map(item=><div key={item.id} className="mt-2 flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-[1_1_160px]">
          <div className="truncate text-sm">{item.name}</div>
          <span className={muted}>{format(item.due,currentLanguage,item.dateOnly)}</span>
        </div>
        {item.saved ? <span className={muted}>{t('sf_planned')}</span>
          : item.preview ? <span className={muted}>{t('sf_fromPreview')}</span>
          : <button className={button} onClick={()=>model.show(item)}><CalendarClock size={14}/>{t('sf_reviewTime')}</button>}
      </div>)}
    </div>}
    {stopped.length>0 && <details className="mt-3 border-t border-gray-100 pt-2 dark:border-gray-700">
      <summary className={'cursor-pointer '+muted}>{t('sf_stopped')} · {stopped.length}</summary>
      {stopped.map(chat=><div key={chat.chatId} className="mt-2 flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm">{chat.name}</span>
        <button className={link} onClick={()=>openChat(chat.chatId)}>{t('sf_viewOriginal')}</button>
      </div>)}
    </details>}
    {model.oldDrafts.length>0&&<button className={'mr-3 mt-2 '+link} onClick={model.showOldDrafts}>{t('sf_oldDrafts')} ({model.oldDrafts.length})</button>}
    {ignored.length>0&&<button className={'mt-2 '+link} onClick={model.showIgnored}>{t('sf_ignored')} ({ignored.length})</button>}
    {panel&&<FollowUpDialog key={panel.mode} model={model}/>}
  </section>
}
