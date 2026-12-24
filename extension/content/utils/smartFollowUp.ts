// Only facts supported by the selected conversation. Dates are in the device's local zone.
export type Signal = 'promise' | 'callback' | 'quote'
/** `media` names the type of a message without a text. Its content is never read. */
export type Media = 'image' | 'audio' | 'video' | 'document'
export type Line = { id: string; at: number; mine: boolean; text: string; media?: Media }
export type Candidate = Line & { kind: Signal; due?: number; exact: boolean; dateOnly?: boolean }
export const WEEK = 7 * 86400000

const normalize = (text: string) => text.normalize('NFKC').toLowerCase()
  .normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim()

const optOut = /别再(?:联系|给我发)|别联系|不要再?(?:联系|给我发)|不用再联系|不再联系|请勿联系|退订|取消订阅|名单.{0,6}(?:删|移除)|^stop[!. ]*$|\b(?:unsubscribe|opt out|stop (?:contacting|texting|messaging|calling) me|(?:do not|don't) (?:contact|message|text|call) (?:me|us)|remove me from|no more texts|no quiero (?:recibir )?mas mensajes|no me (?:contactes|escribas|llames)|no vuelvas a escribirme|nao me (?:mande|envie|contate)|nao entre em contato|pare de me|tira meu numero da lista)\b/
// Use the same decision for the existing Today preview and a full, authorized scan.
export function isOptOut(text: string) {
  const value = normalize(text)
  return !/^(?:>|[“"]|forwarded message)/.test(value) &&
    !/\b(?:do not|don't|never) stop (?:contacting|messaging|calling|texting) me\b/.test(value) &&
    optOut.test(value)
}

// Date-only callbacks have a suggested editing time, not a customer-imposed hour.
export function callbackBoundary(item: Pick<Candidate, 'kind' | 'due' | 'dateOnly'>) {
  if (item.kind !== 'callback' || !validTime(item.due)) return undefined
  if (!item.dateOnly) return item.due
  return new Date(item.due).setHours(0, 0, 0, 0)
}

export function validTime(value: unknown): value is number {
  return typeof value === 'number' && value > 0 && Number.isFinite(new Date(value).getTime())
}

// The absence of a time is not permission to contact a customer. A manual
// time may come only from the reminder confirmed for this specific message.
export function callbackHold(item: Candidate, now = Date.now(), confirmedDue?: number) {
  if (item.kind !== 'callback') return null
  const boundary = callbackBoundary(item)
  if (boundary == null && !validTime(confirmedDue)) return 'confirmTime'
  const due = Math.max(boundary ?? 0, validTime(confirmedDue) ? confirmedDue : 0)
  return due > now ? 'upcoming' : null
}

const pause = /不需要了|退款|投诉|有需要我再|已(?:经)?(?:付款|转账|支付)|\b(?:not interested|already paid|i(?:'ve| have)? paid|refund|ya pague|no me interesa|ja paguei|reembolso)\b/
const negative = /不(?:能|用|再|会|要|需要|方便)|别联系|取消|如果|假如|\b(?:no(?! horario\b)|not|don't|cannot|can't|won't|unless|if|cancel|nao|si puedes|se precisar)\b/
const callback = /再?联系我|再联系|给我打电话|再找我|回电|\b(?:contact me|call me|reach out|check (?:back|in)|follow up|message me|text me|llamame|contactame|escribeme|me liga|me ligue|me chama|me chame|me chamar|me ligar)\b/
const change = /改到|改成|改为|改至|换到|换成|调整到|\b(?:make it|(?:move|change)(?: it)? to|reschedule (?:for|to)|cambiar a|mudar para|trocar para)\b/
const leadingPreference = /^(?:(?:那\s*)?(?:我们\s*)?还是|then\b)[,\s]*/
const preference = /\b(?:instead|mejor|em vez)\b/
const reschedule = /改期|改约|改天|推迟|延期|改下时间|\b(?:reschedule|postpone|reprogramar|reagendar|remarcar)\b/
// A customer can withdraw the old time without offering a replacement.
const vagueChange = /(?:换|改|另约|重约|重新约)(?:一?个|下|一下)?(?:时间|时候|日子)|\b(?:(?:another|some other|a different|a new) (?:time|day|date)|(?:change|move|switch) (?:the|our) time|otr[oa] (?:hora|momento|dia|fecha|horario)|outr[oa] (?:hora|momento|dia|data|horario))\b/
const proposal = /^(?:how about|what about|let's do|can we do|could we do|pode ser|que tal|podria ser)\b[,\s]*/
const zoneClarification = /^(?:(?:[a-z]+|my local|new york) time|(?:utc|gmt)(?:\s*[+-]\s*\d{1,2}(?::?\d{2})?)?|[\p{Script=Han}]{1,6}(?:时间|时区)|(?:hora|horario) de [a-z ]+)[.!。！]?$/u
const promise = /(?:我|明天|稍后|今天|下周|周[一二三四五六日]).{0,22}(?:发|给|寄|报|确认|回电)|\b(?:i|we)(?:'ll| will| am going to) (?:send|share|provide|email|check|confirm|get back|call)\b(?:\s+(?:(?:to|with)\s+)?(?:you|me|us|u)\b)?|\b(?:te (?:envio|paso|mando|confirmo)|le (?:envio|mando)|enviare|vou (?:enviar|mandar|confirmar)|envio|mando|confirmo)\b/
const subject = /报价|報價|运费|样品|资料|价格|库存|交期|目录|\b(?:quotation|quote|price|catalog(?:ue)?|sample[s]?|shipping|stock|delivery|cotizacion|presupuesto|muestra[s]?|orcamento|amostras?|frete|preco)\b/
// A discussion topic is safe to strip only at the end. Any additional
// time, zone or condition must still go through the strict clock parser.
const agenda = new RegExp(
  String.raw`(?:(?:到时候?)?(?:聊聊?|讨论|谈谈?)|\b(?:to discuss|to talk about|para hablar de|para discutir)\s+(?:(?:the|la|el|o|a)\s+)?)` +
  String.raw`\s*(?:${subject.source})[。.!?]*$`,
)
const businessChange = new RegExp(
  String.raw`(?:${subject.source})\s*(?:改到|改成|改为|改至|换到|换成|调整到|改期|推迟|延期)|` +
  String.raw`\b(?:reschedule|postpone|reprogramar|reagendar|remarcar)\s+(?:(?:the|our|my|la|el|a|o)\s+)?(?:${subject.source})`,
)
const price = /(?:[$€£¥]|\b(?:sgd|usd|brl|eur|rmb)\s*)\s*\d|\d[\d.,]*\s*(?:元|块|[$€£¥]|usd\b|sgd\b|reais\b|euros?\b)/
const quote = /报价|報價|单价|每(?:台|件|个|箱)|总价|合计|\b(?:quote|quotation|total|each|per (?:piece|unit|box)|price|cotizacion|presupuesto|por unidad|por unidade|orcamento|preco|precio|por las|for \d+)\b/
const fulfilled = /已(?:经)?发|发给你了|请查收|已收到|\b(?:sent|attached|received|already done|enviado|recibido|ja enviei|recebi)\b/
const weekdays = [
  /周日|周天|星期[日天]|\b(?:sunday|domingo)\b/,
  /(?:周|星期)一|\b(?:monday|lunes|segunda)\b/,
  /(?:周|星期)二|\b(?:tuesday|martes|terca)\b/,
  /(?:周|星期)三|\b(?:wednesday|miercoles|quarta)\b/,
  /(?:周|星期)四|\b(?:thursday|jueves|quinta)\b/,
  /(?:周|星期)五|\b(?:friday|viernes|sexta)\b/,
  /(?:周|星期)六|\b(?:saturday|sabado)\b/,
]
const timeHint = /明天|明早|后天|今天|下周|下星期|周末|下个月|下月|稍后|晚点|回头|下午|上午|\b(?:tomorrow|today|tonight|next week|next month|weekend|later|manana|hoy|semana|amanha|hoje|mas tarde|mais tarde|proximo mes)\b|\d{1,2}[:/]\d{1,2}/

// Detection is intentionally broader than scheduling. A clock without a date
// or an unsupported duration still needs a person to choose a local time.
const clockHint = /[零一二两三四五六七八九十\d]\s*[点點时時]|中午|凌晨|晚上|明晚|早上|小时后|分钟后|\d\s*(?:[ap]\.?\s*m\b|h\d*\b)|\b(?:noon|midday|midnight|mediodia|meio-dia|morning|afternoon|evening|hours?|minutes?|horas?|minutos?)\b/
const spokenHour = /\b(?:at|a las?|as) (?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|quarter|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|uma|duas|quatro|sete|oito|nove|dez|onze)\b/

export function afterBusinessDays(at: number, days = 2) {
  const d = new Date(at)
  while (days > 0) {
    d.setDate(d.getDate() + 1)
    if (d.getDay() !== 0 && d.getDay() !== 6) days--
  }
  return d.getTime()
}

// Remove one supported date. A second date or an unknown qualifier must
// survive in the remainder so it cannot silently become a date-only request.
function localDay(text: string, at: number) {
  const date = new Date(at)
  const weekday = weekdays.findIndex(pattern => pattern.test(text))
  if (weekday !== -1) {
    const match = text.match(weekdays[weekday])
    if (!match || match.index === undefined) return
    const prefix = text.slice(0, match.index)
    const suffix = text.slice(match.index + match[0].length)
    const nextWeek = prefix.endsWith('下')
    const offset = nextWeek
      ? 7 + (weekday || 7) - (date.getDay() || 7)
      : (weekday - date.getDay() + 7) % 7 || 7
    date.setDate(date.getDate() + offset)
    const before = prefix.replace(/(?:下|\b(?:on next|on|next|el|na) )$/, '')
    return { date, rest: before + ' ' + suffix.replace(/^-feira\b/, '') }
  }

  const relative = text.match(/大后天|后天|明天|今天|\b(?:today|hoje|hoy|tomorrow|manana|amanha)\b/)
  if (!relative) return
  const day = relative[0]
  let offset = 1
  if (/^(今天|today|hoje|hoy)$/.test(day)) offset = 0
  if (day === '后天') offset = 2
  if (day === '大后天') offset = 3
  date.setDate(date.getDate() + offset)
  return { date, rest: text.replace(day, ' ') }
}

// A leading 还是 expresses a preference. Keep it between alternatives
// so a choice cannot turn into an exact appointment after day extraction.
function callbackClause(text: string) {
  return text.replace(leadingPreference, '').replace(agenda, '')
    .replace(/联系(?=[。.!?]*$)/, '').trim()
}

// Remove only known non-temporal wording. Unknown text, including a bare
// place name, remains part of the expression the clock parser must consume.
function clockText(rest: string, kind: Signal) {
  const action = kind === 'promise'
    ? rest.replace(subject, ' ').replace(/我|会|将|把|发送|发|给你|给您|寄|确认|回电/g, ' ')
      .replace(/\b(?:the|an?|o|la|el)\b/g, ' ').replace(promise, ' ')
    : rest.replace(callback, ' ').replace(change, ' ').replace(preference, ' ').trim()
      .replace(/^actually\b[,\s]*/, '').replace(proposal, '')
  return action
    .replace(/\b(?:please|can you|could you|thanks|thank you|por favor|gracias|obrigad[oa]|sobre o pedido|about the order)\b|麻烦|请|再|谢谢/g, ' ')
    .replace(/[，,。!?！？¿¡]/g, ' ')
    .replace(/\s+/g, ' ').trim().replace(/(?:吧|可以吗|\.)$/, '').trim()
}

function localNumber(token: string): number {
  if (/^\d{1,2}$/.test(token)) return Number(token)
  const digit = (s: string) => '零一二三四五六七八九'.indexOf(s)
  if (token === '两') return 2
  if (token === '零') return 0
  if (/^零?[一二三四五六七八九]$/.test(token)) return digit(token.slice(-1))
  const tens = token.match(/^([二三四五])?十([一二三四五六七八九])?$/)
  if (!tens) return NaN
  return (tens[1] ? digit(tens[1]) : 1) * 10 + (tens[2] ? digit(tens[2]) : 0)
}

const fractions: Record<string, number> = { '半': 30, '一刻': 15, '三刻': 45 }

function chineseClock(text: string) {
  const period = text.match(/^(上午|早上|下午|晚上|凌晨)/)?.[1]
  const body = text.slice(period?.length || 0).trim()
  const match = body.match(/^([0-9零一二两三四五六七八九十]{1,3})\s*[点點时時](?:\s*(半|一刻|三刻|[0-9零一二三四五六七八九十]{1,3}分?))?$/)
  const colon = period && body.match(/^(\d{1,2}):(\d{2})$/)
  const clock = match || colon
  if (!clock) return
  let hour = localNumber(clock[1])
  const tail = clock[2]
  if (tail && /^[1-9一二三四五六七八九]$/.test(tail)) return
  const minute = tail ? fractions[tail] ?? localNumber(tail.replace(/分$/, '')) : 0
  if (period) {
    // Do not guess which 12 o'clock a daypart refers to.
    if (hour >= 12 || (hour === 0 && period !== '凌晨')) return
    if (period === '下午' || period === '晚上') hour += 12
  } else if (hour >= 1 && hour <= 12) return
  return { hour, minute }
}

// Every accepted format is anchored at both ends. A partial clock is not
// evidence of an exact hour, even when a calendar date was recognized.
function localClock(text: string) {
  if (/^(?:(?:at )?(?:noon|midday)|(?:al )?mediodia|(?:ao )?meio-dia)$/.test(text)) {
    return { hour: 12, minute: 0 }
  }
  const clock = text.replace(/^(?:at|a las|a la|as|a) /, '')
  const twelve = clock.match(/^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?$/)
  if (twelve) {
    const hour = Number(twelve[1])
    if (hour < 1 || hour > 12) return
    return { hour: hour % 12 + (twelve[3] === 'p' ? 12 : 0), minute: Number(twelve[2] || 0) }
  }
  const full = clock.match(/^(\d{1,2})(?::(\d{2})|h(\d{2})?)$/)
  if (full) return { hour: Number(full[1]), minute: Number(full[2] || full[3] || 0) }
  return chineseClock(clock)
}

export function suggestedDate(text: string, at: number, kind?: Signal) {
  const unspecified = { due: undefined, exact: false }
  const s = normalize(text).replace('明早', '明天早上')
  const day = localDay(kind === 'promise' ? s : callbackClause(s), at)
  if (!day) return unspecified
  const { date, rest } = day
  // A seller's deadline can supply a reminder. A request to call before
  // a deadline does not establish a specific contact time.
  const deadline = kind === 'promise' ||
    (!kind && !callback.test(s) && !change.test(s) && !preference.test(s) && !leadingPreference.test(s))
  const remaining = clockText(rest, kind ?? 'callback')
  const expression = deadline ? remaining.replace(/前$/, '').trim() : remaining
  const dateOnly = expression === ''
  const clock = dateOnly ? { hour: 10, minute: 0 } : localClock(expression)
  if (!clock) return unspecified
  const { hour, minute } = clock
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 23 || minute > 59) return unspecified
  date.setHours(hour, minute, 0, 0)
  if (date.getHours() !== hour || date.getMinutes() !== minute) return unspecified
  // A repeated wall time during a fall-back transition has two possible instants.
  const nextDay = new Date(date)
  nextDay.setDate(date.getDate() + 1)
  const shift = nextDay.getTimezoneOffset() - date.getTimezoneOffset()
  if (!dateOnly && shift > 0) {
    const later = new Date(date.getTime() + shift * 60000)
    if (later.getHours() === hour && later.getMinutes() === minute) return unspecified
  }
  return { due: date.getTime(), dateOnly, exact: !dateOnly }
}

// A timing hint can retire the previous appointment even if we cannot parse
// a new one. Only exclude clearly separate events such as shipping or stock.
const contactContext = /联系|通话|回电|电话|见面|聊|讨论|谈|\b(?:call|appointment|meeting|talk|discuss|llamada|cita|hablar|ligacao|reuniao|conversar)\b/
const separateEvent = /发货|送货|到货|取货|交货|物流|\b(?:delivery|shipping|entrega|envio|warehouse|units?|(?:shop|store) (?:opens?|closes?)|order (?:arrives?|ships?))\b/
const otherDate = /\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[-.]\d{1,2}\b|[零一二两三四五六七八九十\d]+(?:月|号|日|天后)|\b(?:days?|dias?|weeks?|semanas?|now)\b/
const calendarMonth = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?\b/
const businessRequest = /发|寄|改报价|多少钱|多少錢|\b(?:send|share|provide|email|cost|arrive|deliver|enviar|mandar)\b/

function revisesCallback(s: string, dated: boolean, previous: Candidate | null, linkedPreview: boolean) {
  if (previous?.kind !== 'callback' && !linkedPreview) return false
  const moving = reschedule.test(s)
  if (!moving && !dated && !vagueChange.test(s) && !zoneClarification.test(s) &&
      !otherDate.test(s) && !calendarMonth.test(s)) return false
  if (contactContext.test(s)) return true
  if (businessChange.test(s)) return false
  if (moving || change.test(s)) return true
  const clause = callbackClause(s)
  return !separateEvent.test(clause) && !(subject.test(clause) && businessRequest.test(clause))
}

export function recognize(lines: Line[], now = Date.now(), priorCallbackAt?: number): Candidate | 'blocked' | 'pause' | null {
  if (lines.some(line => !line.mine && isOptOut(line.text))) return 'blocked'
  let candidate: Candidate | null = null
  let requested = false
  for (const line of lines) {
    const s = normalize(line.text)
    if (!line.mine && pause.test(s)) return 'pause'
    const dated = timeHint.test(s) || clockHint.test(s) || spokenHour.test(s) || weekdays.some(re => re.test(s))
    const linkedPreview = lines.length === 1 && priorCallbackAt !== undefined && line.at > priorCallbackAt
    const revision: boolean = !line.mine && revisesCallback(s, dated, candidate, linkedPreview)
    const uncertain = negative.test(s) || fulfilled.test(s)
    if (!s || (uncertain && !revision)) {
      candidate = null
      requested = false
      continue
    }
    if (!line.mine) {
      if (candidate?.kind === 'quote') candidate = null
      if (revision || (dated && callback.test(s))) {
        // Never inherit the old date, hour or confirmation. A fragment that
        // merely mentions another day cannot unlock contact at midnight.
        const timing = suggestedDate(line.text, line.at, 'callback')
        const pending: boolean = revision && (uncertain || !timing.exact)
        candidate = { ...line, kind: 'callback', ...(pending ? { exact: false, due: undefined } : timing) }
      }
      requested = subject.test(s)
      continue
    }
    if (!/[?吗嗎]/.test(s) && price.test(s) && (quote.test(s) || requested)) {
      const due = afterBusinessDays(line.at)
      candidate = { ...line, kind: 'quote', due, exact: true }
    } else if (!/[?吗嗎]/.test(s) && promise.test(s) && (subject.test(s) || (dated && requested))) {
      candidate = { ...line, kind: 'promise', ...suggestedDate(line.text, line.at, 'promise') }
    } else if (candidate?.kind === 'quote' || (candidate?.kind === 'callback' && line.at >= (candidate.due ?? Infinity))) {
      candidate = null
    }
    requested = false
  }
  return candidate?.kind === 'quote' && candidate.due! > now ? null : candidate
}
