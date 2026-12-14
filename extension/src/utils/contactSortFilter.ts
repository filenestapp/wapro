import { debugLogger } from '../utils/debug';

export interface ContactFilterOptions {
  cedFilterDays?: number; // Filter by CED within X days (default: 90 days)
  enableCedFilter?: boolean; // Enable/disable CED filter
}

/**
 * Sort contacts by priority: pin > ced (asc) > preview timestamp (desc) > hasChat > others
 * @param contacts - Array of contacts to sort
 * @returns Sorted array of contacts
 */
export function sortContactsByPriority(contacts: any[]): any[] {
  return [...contacts].sort((a, b) => {
    // Priority 0: Pinned contacts first
    const aIsPinned = a?.contactInfo?.pin === true;
    const bIsPinned = b?.contactInfo?.pin === true;
    if (aIsPinned && !bIsPinned) return -1;
    if (!aIsPinned && bIsPinned) return 1;

    // Priority 1: Has CED (contract end date) - earlier dates first
    const aCed = a?.customData?.ced ? new Date(a.customData.ced).getTime() : 0;
    const bCed = b?.customData?.ced ? new Date(b.customData.ced).getTime() : 0;
    if (aCed && bCed) {
      return aCed - bCed; // Ascending order (earlier dates first)
    }
    if (aCed && !bCed) return -1; // Has CED comes first
    if (!aCed && bCed) return 1;

    // Priority 2: Has preview with timestamp (descending - most recent first)
    const aPreviewTimestamp = a?.customData?.lastMessageTimestamp || a?.preview?.timestamp || 0;
    const bPreviewTimestamp = b?.customData?.lastMessageTimestamp || b?.preview?.timestamp || 0;
    if (aPreviewTimestamp && bPreviewTimestamp) {
      return bPreviewTimestamp - aPreviewTimestamp; // Descending order
    }
    if (aPreviewTimestamp && !bPreviewTimestamp) return -1;
    if (!aPreviewTimestamp && bPreviewTimestamp) return 1;

    // Priority 3: Has chat (hasChat flag)
    const aHasChat = a?.hasChat === true;
    const bHasChat = b?.hasChat === true;
    if (aHasChat && !bHasChat) return -1;
    if (!aHasChat && bHasChat) return 1;

    // Priority 4: Original logic - lastMessageTimestamp (descending)
    const aTimestamp = a?.customData?.lastMessageTimestamp ?? 0;
    const bTimestamp = b?.customData?.lastMessageTimestamp ?? 0;
    return bTimestamp - aTimestamp;
  });
}

/**
 * Filter contacts by CED (contract end date) within specified days
 * @param contacts - Array of contacts to filter
 * @param options - Filter options
 * @returns Filtered array of contacts
 */
export function filterContactsByCED(contacts: any[], options: ContactFilterOptions = {}): any[] {
  const {
    cedFilterDays = 90,
    enableCedFilter = false
  } = options;

  if (!enableCedFilter) {
    return contacts;
  }

  // 归一化到天级：从今天零点开始算
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const startMs = todayStart.getTime();
  const endMs = startMs + cedFilterDays * 24 * 60 * 60 * 1000;

  return contacts.filter(contact => {
    const ced = contact?.customData?.ced;
    if (!ced) return false;

    const cedDate = new Date(ced);
    if (isNaN(cedDate.getTime())) return false;

    // CED 也归一化到当天零点
    cedDate.setHours(0, 0, 0, 0);
    const cedMs = cedDate.getTime();

    // 只保留：今天 <= CED <= 未来N天
    return cedMs >= startMs && cedMs <= endMs;
  });
}

/**
 * Get CED filter options for UI
 * @returns Array of CED filter options
 */
export function getCedFilterOptions() {
  return [
    { value: 7, label: '7 days' },
    { value: 14, label: '14 days' },
    { value: 30, label: '30 days' },
    { value: 60, label: '60 days' },
    { value: 90, label: '90 days' },
    { value: 180, label: '180 days' },
    { value: 365, label: '1 year' }
  ];
}

/**
 * Sort and filter contacts with combined logic
 * @param contacts - Array of contacts to process
 * @param options - Filter options
 * @returns Processed array of contacts
 */
export function processContacts(contacts: any[], options: ContactFilterOptions = {}): any[] {
  // First filter by CED
  let processed = filterContactsByCED(contacts, options);

  // Then sort by priority
  processed = sortContactsByPriority(processed);

  return processed;
}
