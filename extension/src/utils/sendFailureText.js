// The reason of a failed send is stored in English, because the services compare and sync it.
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
  [/^Message send result was not OK$/, 'sendFailOther'],
  // The reasons of content/services/WAProService.ts
  [/^WAPro is not ready$/, 'sendFailNotReady'],
  [/^File message send failed$/, 'sendFailFile'],
  [/^List message send failed$/, 'sendFailList'],
  [/^Event message send failed$/, 'sendFailEvent'],
  [/^(.+ )?(message|reaction) send failed(, not string)?$/i, 'sendFailOther'],
  [/^Unknown error$/, 'unknownError'],
];

/** The text for a person. A reason that is not known, such as one from WhatsApp, stays as it is. */
export const sendFailureText = (reason, t) => {
  const known = typeof reason === 'string' && REASONS.find(([pattern]) => pattern.test(reason));
  return known ? t(known[1]) : reason;
};
