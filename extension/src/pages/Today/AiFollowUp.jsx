import React, { useState } from 'react'
import { Check, ListChecks, MessageCircle, Sparkles } from 'lucide-react'
import { useTranslation } from '../../hooks/useTranslation'
import { button, Evidence, field, format, localInput, muted, primary } from './SmartFollowUp'

// Asked after the check on this device, when the number of chats to send is known.
export function AiConsent({ model }) {
  const { t } = useTranslation()
  const { chats, unsent, balance } = model.panel
  const { batches, batchCredits } = model
  const skipped = unsent.length
  const tooFew = balance !== null && balance < batchCredits
  return <div className="space-y-3">
    <p>{t('sf_consentSend', { count: chats.length })}</p>
    {skipped > 0 && <p className={'break-words ' + muted}>{t('sf_consentSkipped', { count: skipped })} {unsent.join(', ')}</p>}
    <p className="font-medium">{t('sf_consentCost', { batches, credits: batches * batchCredits })}{' '}
      {balance !== null && t('sf_consentLeft', { count: balance })}</p>
    {!model.canAdd && <p className={muted}>{t('sf_consentPlan')}</p>}
    {tooFew && <p role="alert" className="text-xs text-[#B42318] dark:text-red-300">{t('sf_quota')}</p>}
    <div className="flex flex-wrap gap-2">
      <button className={primary} disabled={model.busy || tooFew} onClick={model.analyze}><Sparkles size={14}/>{t('sf_analyze')}</button>
      <button className={button} disabled={model.busy} onClick={model.skipAnalysis}>{t('sf_localOnly')}</button>
    </div>
  </div>
}

function Suggestion({ model, chat, suggestion }) {
  const { t, currentLanguage } = useTranslation()
  const { source, dueAt, dateOnly } = suggestion
  const [title, setTitle] = useState(suggestion.action)
  const [when, setWhen] = useState(dueAt && dueAt > Date.now() ? localInput(dueAt) : '')
  const [error, setError] = useState(null)
  const added = !!model.suggestionTask(chat, suggestion)
  return <form className="border-t border-gray-100 py-3 dark:border-gray-700" onSubmit={async e => {
    e.preventDefault()
    if (added || !title.trim() || !when) return
    setError(null)
    setError(await model.addSuggestion(chat, suggestion, title, new Date(when)))
  }}>
    <div className={muted}>{t('sf_' + suggestion.kind)} · {dueAt
      ? t('sf_aiTime', { time: format(dueAt, currentLanguage, dateOnly) }) : t('sf_aiNoTime')}</div>
    {!model.canAdd && <p className="break-words font-medium">{suggestion.action}</p>}
    <blockquote className="my-2 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-lg border-l-2 border-[#B9A8FF] bg-[#FAF9FF] p-2.5 text-sm dark:bg-gray-900">
      <span className={'block ' + muted}>{source.mine ? t('sf_me') : chat.name} · {format(source.at, currentLanguage)}</span>
      <span dir="auto">{source.text}</span>
    </blockquote>
    {model.canAdd && !added && <>
      <label className="block">{t('sf_title')}
        <input className={field} required maxLength={150} value={title} onChange={e => setTitle(e.target.value)}/>
      </label>
      <label className="mt-2 block">{t('sf_time')}
        <input className={field} required type="datetime-local" min={localInput(Date.now())} value={when} onChange={e => setWhen(e.target.value)}/>
      </label>
    </>}
    {error && <p role="alert" className="mt-2 text-xs text-[#B42318] dark:text-red-300">{t('sf_' + error)}</p>}
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {added
        ? <span role="status" className="inline-flex items-center gap-1 text-xs font-medium text-[#166534] dark:text-green-300"><Check size={14}/>{t('todayTodoAdded')}</span>
        : model.canAdd && <button className={primary} disabled={model.busy}>{t('sf_save')}</button>}
      <button type="button" className={button} disabled={model.busy}
        onClick={async () => setError(await model.openSource(chat, suggestion))}><MessageCircle size={14}/>{t('todayOpenChat')}</button>
    </div>
  </form>
}

// A to-do from another message or one added by hand can be about the same matter. The user decides.
function ExistingTodos({ todos }) {
  const { t, currentLanguage } = useTranslation()
  if (!todos.length) return null
  return <div className="mt-2 rounded-lg bg-[#FEF3C7] p-2.5 text-xs leading-5 text-[#92400E] dark:bg-yellow-900/30 dark:text-yellow-200">
    <p className="flex items-center gap-1 font-medium"><ListChecks size={14} className="flex-none"/>{t('sf_existing', { count: todos.length })}</p>
    <ul className="mt-1 max-h-24 overflow-auto">
      {todos.map(todo => <li key={todo.id} className="break-words">
        {todo.title}{todo.dueDate && ' · ' + format(todo.dueDate, currentLanguage)}
      </li>)}
    </ul>
  </div>
}

export function AiResults({ model }) {
  const { t } = useTranslation()
  const { ai, total, found, unsent, leaving } = model.panel
  const withItems = ai.analysed.filter(chat => chat.suggestions.length > 0)
  const cited = new Set(ai.analysed.flatMap(chat => chat.suggestions.map(s => s.source.id)))
  const local = found.filter(item => model.isVisible(item) && !cited.has(item.id))
  const missed = [...ai.missed.map(chat => chat.name), ...unsent]
  return <>
    {leaving && <div role="alert" className="mb-3 rounded-lg bg-gray-100 p-3 dark:bg-gray-700">
      <p>{t('sf_leave')}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className={primary} autoFocus onClick={model.stay}>{t('sf_stay')}</button>
        <button className={button} onClick={model.close}>{t('sf_discard')}</button>
      </div>
    </div>}
    {ai.notice && <p role="alert" className="mb-3 rounded-lg bg-gray-100 p-2 text-xs dark:bg-gray-700">{t('sf_' + ai.notice.key, { count: ai.notice.count })}</p>}
    <p className={muted}>{t('sf_aiSummary', { count: ai.analysed.length, total })}</p>
    {missed.length > 0 && <p className="my-2 break-words text-xs text-[#B42318] dark:text-red-300">{t('sf_aiMissed')} {missed.join(', ')}</p>}
    {ai.analysed.length > 0 && !withItems.length && <p className="mt-3">{t('sf_aiNone')}</p>}
    {withItems.map(chat => <section key={chat.chatId} className="mt-3">
      <h3 className="break-words font-semibold">{chat.name}</h3>
      <ExistingTodos todos={model.existingTodos(chat)}/>
      {chat.suggestions.map(suggestion => <Suggestion key={suggestion.source.id} model={model} chat={chat} suggestion={suggestion}/>)}
    </section>)}
    {local.length > 0 && <section className="mt-4 border-t border-gray-200 pt-3 dark:border-gray-700">
      <h3 className="font-semibold">{t('sf_aiLocal')}</h3>
      <p className={muted}>{t('sf_aiLocalHelp')}</p>
      {local.map(item => <div key={item.id} className="mt-3"><Evidence model={model} item={item}/></div>)}
    </section>}
  </>
}
