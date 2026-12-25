/**
 * The phone number of a group member as WhatsApp shows it, or '' if it is hidden. Without a number
 * (`@lid`) `phone` holds the digits of the ID, which nobody can call.
 */
export function memberPhone(member) {
  const [digits, server] = (member?.id || '').split('@');
  const shown = member?.formattedPhone || member?.phone || '';
  if (server !== 'lid') return shown;
  return [member.formattedPhone, member.phone].find((text) => /\d/.test(text || '') && text.replace(/\D/g, '') !== digits) || '';
}

const rank = (member) => (member.isSuperAdmin ? 3 : member.isAdmin ? 2 : 1);

export const memberName = (member) => member?.name || member?.pushname || member?.notifyName || memberPhone(member);

/** Administrators first, then by name. */
export const sortMembers = (members) => [...(members || [])].sort((a, b) =>
  rank(b) - rank(a) || memberName(a).toLowerCase().localeCompare(memberName(b).toLowerCase()));
