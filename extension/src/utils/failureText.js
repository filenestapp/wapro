// The reason of a failure is stored and thrown in English, because the services compare and sync it.
// It is translated only where a person reads it.
const REASONS = [
  [/^Contact not found$/i, 'sendFailContactMissing'],
  [/^Skipped contact marked as spam$/, 'sendFailSpam'],
  [/^Skipped blocked contact$/, 'sendFailBlocked'],
  [/^Invalid phone number$/i, 'invalidPhone'],
  [/^Failed to send text message to /, 'sendFailText'],
  [/^Failed to send file message to /, 'sendFailFile'],
  [/^Failed to send list message to /, 'sendFailList'],
  [/^Failed to send event message to /, 'sendFailEvent'],
  [/^(Message send result was not OK|Promise rejected)$/, 'sendFailOther'],
  // The reasons of content/services/WAProService.ts
  [/^WAPro is not ready$/, 'sendFailNotReady'],
  [/^File message send failed$/, 'sendFailFile'],
  [/^List message send failed$/, 'sendFailList'],
  [/^Event message send failed$/, 'sendFailEvent'],
  [/^(.+ )?(message|reaction) send failed(, not string)?$/i, 'sendFailOther'],
  [/^Unknown error( occurred)?$/, 'unknownError'],
  // To-dos and flows
  [/^Execution did not complete$/, 'failNotCompleted'],
  [/^Template not found: /, 'failTemplateMissing'],
  [/^(Workflow|Action) not found(: |$)/, 'failFlowMissing'],
  [/^(No workflow specified|Workflow node requires workflowId)$/, 'failFlowNotChosen'],
  [/^Workflow cycle detected: /, 'failFlowLoop'],
  [/^Invalid workflow graph \(step /, 'failFlowStep'],
  [/^(Invalid (workflow graph|action configuration)|Unsupported workflow node type|Unknown execution type)/, 'failFlowInvalid'],
  [/^No contacts specified/, 'failNoRecipients'],
  [/^(Empty message content|No message source specified$|Message is empty$|List config is empty$|Event config is empty$|Campaign has no sendable content$)/, 'failEmptyMessage'],
  // Bulk messages and media
  [/^(Media is empty|Missing (media data|stored media|CSV attachment)|No valid media files|Media file not found|Invalid media data|Failed to fetch media|Failed to read file( as data URL$|: |$))/, 'failMediaMissing'],
  [/^(CSV rows do not match campaign recipients|Ambiguous legacy CSV attachment|Missing or inconsistent CSV row data|Unsupported CSV message format|Missing CSV variant)$/, 'failCsvData'],
  [/^(The (account|sign-in) changed|(Media s|S)ession (or workspace )?changed( (before|during) [\w ]+)?|The workspace or account changed (while|during) [\w -]+|(Todo execution|Bulk send|Workflow) stopped because the [\w ]+ changed)$|^Workspace mismatch/, 'failAccountChanged'],
  // Connection
  [/^(User|The request was|Request) cancelled$/, 'failCancelled'],
  [/^HTTP error! status: 5\d\d$/, 'failServer'],
  [/^(Invalid response format|Translation returned invalid JSON format|Response body is not readable|Unexpected .* response|HTTP error! status: \d+)$/, 'failAnswer'],
  // Tags, files and AI analysis
  [/^Tag ".*" already exists$/, 'failTagExists'],
  [/^Tag not found$/, 'failTagMissing'],
  [/^(JSON file must contain an array|Failed to parse CSV|Unexpected (token|end of JSON)|Expected .* in JSON)/, 'failFileFormat'],
  [/^Selected prompt not found/, 'failPromptMissing'],
];

// No answer came. Only the texts of our own code and of the browser: a translated text can also speak of a timeout.
const TIMEOUT = /^((WhatsApp request|Request|\S+ response|Sync|WA Pro method '.*') time(d )?out\b|Timeout waiting for |The cloud did not answer in time$)/;
const CONNECTION = /^(Failed to fetch(?! media)|Failed to connect to server|Network error|Network protocol error|NetworkError|Load failed|WebSocket )|ERR_(NETWORK|INTERNET|CONNECTION)/;
// WhatsApp could not tell whether it took the message.
const UNSURE_SEND = /^(ERROR_NETWORK|Message send no result)$/;

// The connection was lost after the request had left (UNKNOWN_OUTCOME of apiClient.ts).
const LOST_ANSWER = /^The connection was interrupted\. The request may have been completed\.$/;
const withoutAnswer = (reason) => [TIMEOUT, CONNECTION, UNSURE_SEND, LOST_ANSWER].some((pattern) => pattern.test(reason));
// The panel was closed or the account changed in the middle of a run. These have texts of their own.
const INTERRUPTED = /^(Execution did not complete$|(Todo execution|Workflow) stopped because )/;

const TODO_SENDS = /^Failed to send message to (\d+) contact\(s\): (.*)$/s;
/** "<contact>: <reason>; <contact>: <reason>". The ID of a contact is like 123@c.us or 123_c.us. */
const sendsOf = (reason) => (typeof reason === 'string' && reason.match(TODO_SENDS)?.[2]
  .split(/; (?=\S+[@_]\S+: )/)
  .map((part) => part.match(/^(\S+): (.*)$/s) ?? [part, '', part])
  .map(([, contactId, why]) => ({ contactId, why }))) || null;

/** A message or a flow that failed like this may have been sent or run, so nobody may be told to just repeat it. */
export const isUnsure = (reason) => {
  if (typeof reason !== 'string') return false;
  const sends = sendsOf(reason);
  if (sends) return sends.some(({ why }) => isUnsure(why));
  return withoutAnswer(reason) || INTERRUPTED.test(reason);
};

const knownText = (reason, t) => {
  if (typeof reason !== 'string') return undefined;
  const key = REASONS.find(([pattern]) => pattern.test(reason))?.[1];
  return key && t(key, { steps: reason.match(/\(step ([\d, ]+)\)/)?.[1] });
};

/**
 * The text for the saved reason of a message, to-do or flow that failed.
 * A reason that is not known, such as one from WhatsApp, stays as it is.
 */
export const failureText = (reason, t, nameOf = (contactId) => contactId.split(/[@_]/)[0]) => {
  const sends = sendsOf(reason);
  if (!sends) return withoutAnswer(reason) ? t('failUnsure') : knownText(reason, t) ?? reason;
  const failed = sends.filter(({ why }) => !isUnsure(why));
  const unsure = sends.filter(({ why }) => isUnsure(why));
  const list = (texts) => texts.join(t('arListSeparator'));
  return [
    failed.length && t('failContacts', {
      count: failed.length,
      reason: list(failed.map(({ contactId, why }) => `${nameOf(contactId)} (${failureText(why, t)})`)),
    }),
    unsure.length && t('failContactsUnsure', { count: unsure.length, names: list(unsure.map(({ contactId }) => nameOf(contactId))) }),
  ].filter(Boolean).join('\n');
};

/** The title and the text about a campaign that stopped. Messages may have been sent, so without an answer it does not say "failed". */
export const campaignFailure = (reason, t) => isUnsure(reason)
  ? { title: t('runUnconfirmed'), message: failureText(reason, t) }
  : { title: t('campaignFailed'), message: t('campaignFailedReason', { reason: failureText(reason, t) || t('unknownError') }) };

/** An error whose message is already a text for the person. */
export const shownError = (text) => Object.assign(new Error(text), { shown: true });

/**
 * The text for an error that was caught while nothing was sent or run, so it can be tried again.
 * The server explains its refusals itself.
 * Any other message that is not known is for developers: the person reads `fallback` instead.
 */
export const errorText = (error, t, fallback) => {
  const message = typeof error === 'string' ? error : error?.message;
  if (error?.shown) return message;
  if (LOST_ANSWER.test(message)) return t('failUnsure');
  if (TIMEOUT.test(message)) return t('failTimeout');
  if (CONNECTION.test(message)) return t('failConnection');
  return knownText(message, t) || (error?.name === 'APIError' && message) || fallback;
};
