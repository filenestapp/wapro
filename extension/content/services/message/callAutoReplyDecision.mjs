/**
 * @typedef {'knowledge' | 'custom'} CallAutoReplySource
 * @typedef {'missed' | 'rejected'} CallAutoReplyOutcome
 * @typedef {{ enabled?: boolean, source?: CallAutoReplySource, customMessage?: string }} CallAutoReplyRule
 * @typedef {{ missed?: CallAutoReplyRule, rejected?: CallAutoReplyRule }} CallAutoReplySettings
 * @typedef {{ enabled: boolean, source: CallAutoReplySource, customMessage: string }} NormalizedCallAutoReplyRule
 * @typedef {{ missed: NormalizedCallAutoReplyRule, rejected: NormalizedCallAutoReplyRule }} NormalizedCallAutoReplySettings
 * @typedef {{ enabled: boolean, outcome: CallAutoReplyOutcome, source: CallAutoReplySource, customMessage: string }} ResolvedCallAutoReplyConfig
 */

const DEFAULT_RULE = {
  enabled: false,
  source: 'knowledge',
  customMessage: '',
};

function normalizeSource(source) {
  return source === 'custom' ? 'custom' : 'knowledge';
}

function normalizeRule(rule) {
  const source = normalizeSource(rule?.source);
  return {
    enabled: rule?.enabled === true || rule?.enabled === 'true',
    source,
    customMessage: source === 'custom' && typeof rule?.customMessage === 'string'
      ? rule.customMessage.trim()
      : '',
  };
}

/**
 * @param {CallAutoReplySettings | undefined | null} settings
 * @returns {NormalizedCallAutoReplySettings}
 */
export function normalizeCallAutoReplySettings(settings) {
  const parsedSettings = typeof settings === 'string'
    ? (() => {
      try {
        return JSON.parse(settings);
      } catch (_error) {
        return {};
      }
    })()
    : settings;

  return {
    missed: normalizeRule(parsedSettings?.missed || DEFAULT_RULE),
    rejected: normalizeRule(parsedSettings?.rejected || DEFAULT_RULE),
  };
}

function getOutcome(callOutcome) {
  if (callOutcome === 'Missed' || callOutcome === 'missed') {
    return 'missed';
  }
  if (callOutcome === 'Rejected' || callOutcome === 'rejected') {
    return 'rejected';
  }
  return null;
}

/**
 * @param {{ callOutcome?: string, settings?: CallAutoReplySettings }} input
 * @returns {ResolvedCallAutoReplyConfig | null}
 */
export function resolveCallAutoReplyConfig({ callOutcome, settings } = {}) {
  const outcome = getOutcome(callOutcome);
  if (!outcome) {
    return null;
  }

  const normalizedSettings = normalizeCallAutoReplySettings(settings);
  const rule = normalizedSettings[outcome];

  return {
    enabled: rule.enabled,
    outcome,
    source: rule.source,
    customMessage: rule.customMessage,
  };
}
