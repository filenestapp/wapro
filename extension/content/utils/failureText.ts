// Only these exact ones: a text that is already translated can also speak of a timeout.
const TIMEOUT = /^((sendToIframe response|WhatsApp request|Request|\S+ response|Desktop screenshot capture|WhatsApp readiness check|WPP library initialization|WA Pro method '.*') time(d )?out\b|Timeout waiting for |No answer\.$)/i;
const CONNECTION = /^(Failed to fetch(?! media)|Load failed|Network ?error|Network protocol error|WebSocket )|ERR_(NETWORK|INTERNET|CONNECTION)/i;
// WhatsApp could not tell whether it took the message.
const UNSURE_SEND = /^(ERROR_NETWORK|Message send no result)$/;

// The connection was lost after the request had left (UNKNOWN_OUTCOME of src/services/apiClient.ts).
const LOST_ANSWER = /^The connection was interrupted\. The request may have been completed\.$/;

/** Messages of our own code and of the browser. They are in English, for developers. */
const REASONS: Array<[RegExp, string]> = [
  [TIMEOUT, 'failTimeout'],
  [LOST_ANSWER, 'failUnsure'],
  [/Extension context invalidated|Receiving end does not exist|message (port|channel) closed/i, 'failReload'],
  [/^Iframe not available/, 'failPanelGone'],
  [CONNECTION, 'failConnection'],
  [/^HTTP error! status: 5\d\d$/, 'failServer'],
  [/^Invalid workflow graph \(step /, 'failFlowStep'],
  [/^(Workflow|Action) (not found|cycle detected)(: |$)|^(Invalid|Unsupported) (workflow (graph|node)|action configuration)|^No workflow specified$/, 'failFlow'],
  [/^(Unknown error|API (call|request) failed|Message send failed|Request failed|Batch translation failed|Function execution failed|Invalid messages response)/, 'unknownError'],
  [/ is not (a function|defined)$|^(window\.WPP is|getChatMessage method|Clipboard API|WAPro sendMessage) not available$|^Cannot read propert/, 'unknownError'],
];

const reasonOf = (error: unknown): string => {
  const reason = error instanceof Error ? error.message : error;
  // Some messages start with the code of the answer, such as "-1:Request timeout".
  return typeof reason === 'string' ? reason.replace(/^-?\d+ ?: ?/, '') : '';
};

/** The text for a person. A reason that is not known, such as one from the server, stays as it is. */
export const failureText = (error: unknown, t: (key: string) => string): string => {
  const reason = reasonOf(error);
  const key = REASONS.find(([pattern]) => pattern.test(reason))?.[1];
  if (!key) return reason || t('unknownError');
  return t(key).replace('{0}', () => reason.match(/\(step ([\d, ]+)\)/)?.[1] ?? '');
};

/**
 * The same for a flow. Without an answer the panel may still run it, or has sent messages already,
 * so the person is not told that it failed or to try again.
 */
export const flowFailureText = (title: string, error: unknown, t: (key: string) => string): string => {
  const reason = reasonOf(error);
  return [TIMEOUT, CONNECTION, UNSURE_SEND, LOST_ANSWER].some(pattern => pattern.test(reason))
    ? t('failUnsure')
    : `${title}: ${failureText(error, t)}`;
};
