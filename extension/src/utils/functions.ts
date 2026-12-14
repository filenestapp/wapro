import ActionsConfig from "../config/actionsConfig";
import { debugLogger } from '../utils/debug';
import { CustomData, DbContact, DbTodo, WAContact } from "../types/whatsapp";
import { todoService } from "../services/todoService";
import { replaceCustomPlaceholders } from './placeholderValues';

export function DefaultCustomData(): CustomData {
  return {
    email: '',
    customTags: [],
    notes: '',
    linkId: '',
    language: '',
    lastMessage: '',
    lastMessageTimestamp: 0,
    functions: ActionsConfig.getDefaultCheckedActions()
  }
}

export function GetDisplayNameFromContact(contact: WAContact | undefined, defaultName: string = 'unknown'): string {
  if (!contact) return defaultName;
  // const formattedName = contact?.formattedName;
  // if(formattedName && formattedName.length > 0 && formattedName.substring(0, 1) !== '+') return formattedName;
  const verifiedName = contact?.verifiedName;
  if (verifiedName && verifiedName.length > 0) return verifiedName;
  const name = contact?.name;
  if (name && name.length > 0) return name;
  const pushname = contact?.pushname;
  if (pushname && pushname.length > 0) return pushname;
  const shortName = contact?.shortName;
  if (shortName && shortName.length > 0) return shortName;
  const notifyName = contact?.notifyName;
  if (notifyName && notifyName.length > 0) return notifyName;
  const phone = contact?.phone;
  return phone || defaultName;
}

export function GetDisplayNameFromContact2(contact: WAContact | undefined): string {
  if (!contact) return 'unknown';
  debugLogger.log('GetDisplayNameFromContact2', contact);
  return GetDisplayNameFromContact(contact);
}

export async function GetTodoBadgeCount(todoRows?: DbTodo[]): Promise<{ pendingCount: number, overdueCount: number }> {
  if (!todoRows) {
    todoRows = await todoService.list();
  }
  const now = Date.now();
  const pending = todoRows.filter(t => !t.completed);
  const overdue = pending.filter(t => t.dueDate && new Date(t.dueDate).getTime() < now);
  return { pendingCount: pending.length, overdueCount: overdue.length };
}

/**
 * Birthday helper functions
 */

/**
 * Check if a birthday is today
 */
export function isBirthdayToday(birthday: string | undefined): boolean {
  if (!birthday) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const bday = new Date(birthday);
  bday.setHours(0, 0, 0, 0);
  return today.getMonth() === bday.getMonth() && today.getDate() === bday.getDate();
}

/**
 * Check if a birthday is within the next 7 days (including today)
 */
export function isBirthdayThisWeek(birthday: string | undefined): boolean {
  if (!birthday) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const bday = new Date(birthday);
  bday.setHours(0, 0, 0, 0);

  // Set birthday to this year for comparison
  bday.setFullYear(today.getFullYear());

  // If birthday already passed this year, check next year
  if (bday < today) {
    bday.setFullYear(today.getFullYear() + 1);
  }

  // Calculate days until birthday
  const daysUntilBirthday = Math.floor((bday.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

  return daysUntilBirthday >= 0 && daysUntilBirthday <= 7;
}

/**
 * Check if a birthday is in the current calendar month
 */
export function isBirthdayThisMonth(birthday: string | undefined): boolean {
  if (!birthday) return false;
  const today = new Date();
  const bday = new Date(birthday);

  // Check if the birthday's month matches the current month
  return today.getMonth() === bday.getMonth();
}

/**
 * Calculate the number of days until the next birthday
 */
export function getDaysUntilBirthday(birthday: string | undefined): number {
  if (!birthday) return Infinity;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const bday = new Date(birthday);
  bday.setHours(0, 0, 0, 0);

  // Set birthday to this year
  bday.setFullYear(today.getFullYear());

  // If birthday already passed this year, use next year
  if (bday < today) {
    bday.setFullYear(today.getFullYear() + 1);
  }

  return Math.floor((bday.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

// export function getUniqueContactId(contactId: string, userId?: number): string {
//   //判断contactId是否有_，如果是则返回contactId，否则返回userId + '_' + contactId
//   if(contactId.indexOf('_') !== -1) {
//     return contactId;
//   }
//   if(!userId) {
//     userId = authService.getUserId();
//   }
//   return userId?.toString() + '_' + contactId;
// }

// export function getContactIdFromUniqueId(uniqueId: string): string {
//   //判断uniqueId是否有_，如果是则返回uniqueId.split('_')[1]，否则返回uniqueId
//   if(uniqueId.indexOf('_')!== -1) {
//     return uniqueId.split('_')[1];
//   }
//   return uniqueId;
// }

export function getRelativeTimeInMinutes(relativeData: { base: string; offset: string; unit: string }): number {
  const { base, offset, unit } = relativeData;
  const offsetNum = parseInt(offset);

  // Convert offset to hours based on unit
  let offsetInHours = 0;
  if (unit === 'H') {
    offsetInHours = offsetNum;
  } else if (unit === 'M') {
    offsetInHours = offsetNum / 60;
  } else { // 'D'
    offsetInHours = offsetNum * 24;
  }

  return offsetInHours;
}

export function parseRelativeTimeToComponents(timeString: string): { base: string; offset: string; unit: string } | null {
  if (!timeString) return null;

  const upperTime = timeString.toUpperCase().trim();
  // Match patterns like "TODAY+3", "NOW+2h", "TODAY+3d", "START+2h", "TODAY+2DAY", "START+1HOUR"
  const relativeMatch = upperTime.match(/^(TODAY|NOW|START)([+\-]\d+)([DHM]|DAY|HOUR|MINUTE)?$/);

  if (relativeMatch) {
    const [, base, offsetStr, unit] = relativeMatch;
    // Normalize full unit names to single characters
    let normalizedUnit = unit || 'D';
    if (unit === 'DAY') normalizedUnit = 'D';
    else if (unit === 'HOUR') normalizedUnit = 'H';
    else if (unit === 'MINUTE') normalizedUnit = 'M';

    return {
      base: base, // 'TODAY', 'NOW', or 'START'
      offset: offsetStr.replace(/[+\-]/, ''), // Remove +/- sign, store only the number
      unit: normalizedUnit // 'D', 'H', 'M', default to 'D'
    };
  }

  return null;
}

export function generateRelativeTimeString(components: { base: string; offset: string; unit: string }): string {
  if (!components || !components.base || !components.offset) return '';
  const { base, offset, unit } = components;
  // Ensure offset has sign
  const offsetStr = offset.toString().startsWith('+') || offset.toString().startsWith('-')
    ? offset
    : (parseInt(offset) >= 0 ? `+${offset}` : offset);
  return `${base}${offsetStr}${unit || 'D'}`;
}

export function parseRelativeTime(timeString: string, startTimeForReference: string | null = null): string {
  if (!timeString) return '';

  // If it's already a valid datetime-local format (YYYY-MM-DDTHH:mm), return as is
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(timeString)) {
    return timeString;
  }

  // Parse relative time format
  const upperTime = timeString.toUpperCase().trim();
  const now = new Date();

  // Match patterns like "TODAY+3", "NOW+2h", "TODAY+3d", "START+2h", "TODAY+2DAY", "START+1HOUR", etc.
  const relativeMatch = upperTime.match(/^(TODAY|NOW|START)([+\-]\d+)([DHM]|DAY|HOUR|MINUTE)?$/);

  if (relativeMatch) {
    const [, base, offsetStr, unit] = relativeMatch;
    const offset = parseInt(offsetStr);

    // Normalize full unit names to single characters
    let normalizedUnit = unit || 'D';
    if (unit === 'DAY') normalizedUnit = 'D';
    else if (unit === 'HOUR') normalizedUnit = 'H';
    else if (unit === 'MINUTE') normalizedUnit = 'M';

    let resultDate;
    if (base === 'TODAY') {
      // Start from today at 09:00
      resultDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 0, 0);
    } else if (base === 'NOW') {
      // Start from current time
      resultDate = new Date(now);
    } else if (base === 'START' && startTimeForReference) {
      // Start from the provided start time reference
      const startTimeDate = new Date(startTimeForReference);
      if (!isNaN(startTimeDate.getTime())) {
        resultDate = startTimeDate;
      } else {
        return timeString; // Return original if start time is invalid
      }
    } else {
      // Invalid base or no start time reference
      return timeString;
    }

    // Apply offset based on normalized unit
    if (normalizedUnit === 'D') {
      // Days
      resultDate.setDate(resultDate.getDate() + offset);
    } else if (normalizedUnit === 'H') {
      // Hours
      resultDate.setHours(resultDate.getHours() + offset);
    } else if (normalizedUnit === 'M') {
      // Minutes
      resultDate.setMinutes(resultDate.getMinutes() + offset);
    }

    // Return in datetime-local format (YYYY-MM-DDTHH:mm)
    const year = resultDate.getFullYear();
    const month = String(resultDate.getMonth() + 1).padStart(2, '0');
    const day = String(resultDate.getDate()).padStart(2, '0');
    const hours = String(resultDate.getHours()).padStart(2, '0');
    const minutes = String(resultDate.getMinutes()).padStart(2, '0');

    return `${year}-${month}-${day}T${hours}:${minutes}`;
  }

  // If no match, return original string
  return timeString;
}

export const placeholderArray = [
    { key: 'name' },
    { key: 'phone' },
    { key: 'email' },
    { key: 'date' },
    { key: 'time' }
  ]

export function replacePlaceholders(message: string, contact: DbContact | undefined): string {
  if (!message || !contact) return message;

  if (typeof message !== 'string') return message;

  let finalMessage = replaceCustomPlaceholders(message, contact);

  // Replace remaining built-in placeholders with actual contact data.
  finalMessage = finalMessage.replace(/\{name\}/g, GetDisplayNameFromContact(contact.contactInfo, 'Dear'));
  finalMessage = finalMessage.replace(/\{phone\}/g, contact.contactInfo?.formattedPhone || contact.contactInfo?.phone || contact.id.split('@')[0] || '');
  finalMessage = finalMessage.replace(/\{email\}/g, contact.customData?.email || '');
  finalMessage = finalMessage.replace(/\{date\}/g, new Date().toLocaleDateString());
  finalMessage = finalMessage.replace(/\{time\}/g, new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));

  return finalMessage;
}

export function hasPlaceholders(text: string): boolean {
  if (!text) return false;
  const placeholderPattern = /\{[a-zA-Z0-9_.-]+\}/g;
  return placeholderPattern.test(text);
};

export function parseContent(content: string): { type: string; content: any } {
  if(!content) {
    return {
      type: 'text',
      content: ''
    }
  }
  try {
    let parsed = JSON.parse(content);
    
    // Check if it's an array (random texts)
    if (Array.isArray(parsed)) {
      return {
        type: 'random-text',
        content: parsed
      }
    }
    const messageType = parsed.messageType;
    delete parsed.messageType;
    // Check for event message (has name and startTime fields)
    if (messageType === 'event' || (parsed.name && parsed.startTime)) {
      
      return {
        type: 'event',
        content: parsed
      }
    }
    // Check for list message (has buttonText or sections)
    if (messageType === 'list' || parsed.buttonText || parsed.sections) {
      return {
        type: 'list',
        content: parsed
      }
    }
    // Check for media message (has mediaFiles field)
    if (messageType === 'media' || parsed.mediaFiles) {
      return {
        type: 'media',
        content: parsed
      }
    }
    return {
      type: messageType || 'text',
      content: typeof parsed === 'string' ? parsed : JSON.stringify(parsed)
    };
  } catch (error) {
    return {
      type: 'text',
      content: typeof content === 'string' ? content : JSON.stringify(content)
    }
  }
}

// Check if messageContent is JSON (for structured messages or random texts)
export function isJsonMessage(content: string): boolean {
  if (!content || typeof content !== 'string') return false;
  try {
    const parsed = JSON.parse(content);
    // Check if it's an array (random texts) or object (structured message)
    if (Array.isArray(parsed)) {
      return parsed.every(item => typeof item === 'string');
    }
    return parsed && typeof parsed === 'object' && (parsed.messageType || parsed.buttonText || parsed.sections || parsed.mediaFiles);
  } catch (error) {
    return false;
  }
};

// Get message type from JSON content
export function getMessageType(content: string): string {
  if (!content || typeof content !== 'string') return 'text';
  if (!isJsonMessage(content)) return 'text';
  try {
    const parsed = JSON.parse(content);
    // Check if it's an array (random texts)
    if (Array.isArray(parsed)) {
      return 'random-text';
    }
    // Check for event message (has name and startTime fields)
    if (parsed.messageType === 'event' || (parsed.name && parsed.startTime)) {
      return 'event';
    }
    // Check for list message (has buttonText or sections)
    if (parsed.messageType === 'list' || parsed.buttonText || parsed.sections) {
      return 'list';
    }
    // Check for media message (has mediaFiles field)
    if (parsed.messageType === 'media' || parsed.mediaFiles) {
      return 'media';
    }
    return parsed.messageType || 'text';
  } catch (error) {
    return 'text';
  }
};

// Parse JSON structured message content
export function parseStructuredMessage(content: string): any {
  if (!isJsonMessage(content)) return null;
  try {
    return JSON.parse(content);
  } catch (error) {
    debugLogger.error('Failed to parse structured message:', error);
    return null;
  }
};

// Select a random text from array
export function selectRandomText(textsArray: string[]): { selectedText: string, selectedIndex: number } {
  if (!Array.isArray(textsArray) || textsArray.length === 0) return { selectedText: '', selectedIndex: -1 };
  const randomIndex = Math.floor(Math.random() * textsArray.length);
  return { selectedText: textsArray[randomIndex], selectedIndex: randomIndex };
};
