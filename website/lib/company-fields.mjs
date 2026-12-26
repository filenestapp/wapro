const placeholder = /\b(?:todo|tbd|x{3,}|example\.com)\b|\[[^\]]*\]/i;
const email = /^[a-z0-9_+'-]+(?:\.[a-z0-9_+'-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

/** @param {unknown} value */
function publicText(value) {
  if (typeof value !== 'string' || placeholder.test(value)) return '';
  return value.trim();
}

export function normalizeCompany(config) {
  const supportEmail = publicText(config?.supportEmail);
  return {
    legalName: publicText(config?.legalName),
    address: publicText(config?.address),
    supportEmail: email.test(supportEmail) ? supportEmail : '',
  };
}
