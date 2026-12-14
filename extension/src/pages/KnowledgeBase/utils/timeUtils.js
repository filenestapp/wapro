/**
 * Time utilities for knowledge base time-based replies
 */

/**
 * Check if two time-based rules have overlapping time ranges
 * @param {Object} rule1 - First rule with startTime, endTime, daysOfWeek
 * @param {Object} rule2 - Second rule with startTime, endTime, daysOfWeek
 * @returns {boolean} - True if rules overlap, false otherwise
 */
export const checkTimeRulesOverlap = (rule1, rule2) => {
  // Check if there are any overlapping days
  const hasOverlappingDays = rule1.daysOfWeek.some(day => rule2.daysOfWeek.includes(day));
  if (!hasOverlappingDays) {
    return false;
  }

  // Convert time strings to comparable numbers (HHMM format)
  const parseTime = (timeStr) => {
    const [hours, minutes] = timeStr.split(':').map(Number);
    return hours * 100 + minutes;
  };

  const start1 = parseTime(rule1.startTime);
  const end1 = parseTime(rule1.endTime);
  const start2 = parseTime(rule2.startTime);
  const end2 = parseTime(rule2.endTime);

  // Handle midnight-spanning rules
  const spans1 = end1 < start1; // Rule 1 spans midnight
  const spans2 = end2 < start2; // Rule 2 spans midnight

  if (spans1 && spans2) {
    // Both rules span midnight - they always overlap
    return true;
  } else if (spans1) {
    // Rule 1 spans midnight: start1 to 2400, 0000 to end1
    // Overlaps if rule 2 starts before end1 OR ends after start1
    return start2 <= end1 || end2 >= start1;
  } else if (spans2) {
    // Rule 2 spans midnight: start2 to 2400, 0000 to end2
    // Overlaps if rule 1 starts before end2 OR ends after start2
    return start1 <= end2 || end1 >= start2;
  } else {
    // Normal case: neither rule spans midnight
    // Rules overlap if: start1 < end2 AND start2 < end1
    return start1 < end2 && start2 < end1;
  }
};

/**
 * Time matching logic for auto-reply
 * @param {Object} rule - Time-based rule
 * @returns {boolean} - True if current time matches rule
 */
export const isCurrentTimeInRule = (rule) => {
  const now = new Date();
  const currentDay = now.getDay(); // 0 = Sunday, 1 = Monday, etc.
  const currentTime = now.getHours() * 100 + now.getMinutes(); // Format: HHMM

  // Check if current day is in rule's days of week
  if (!rule.daysOfWeek.includes(currentDay)) {
    return false;
  }

  // Convert time strings to comparable numbers
  const parseTime = (timeStr) => {
    const [hours, minutes] = timeStr.split(':').map(Number);
    return hours * 100 + minutes;
  };

  const startTime = parseTime(rule.startTime);
  const endTime = parseTime(rule.endTime);

  // Handle cases where end time is next day (e.g., 22:00 - 06:00)
  if (endTime < startTime) {
    // Rule spans midnight
    return currentTime >= startTime || currentTime <= endTime;
  } else {
    // Normal case
    return currentTime >= startTime && currentTime <= endTime;
  }
};

/**
 * Format days of week for display
 * @param {Array} daysOfWeek - Array of day numbers (0-6)
 * @param {Function} t - Translation function
 * @returns {string} - Formatted days string
 */
export const formatDaysOfWeek = (daysOfWeek, t) => {
  const dayNames = [
    t('sunday'), t('monday'), t('tuesday'), t('wednesday'),
    t('thursday'), t('friday'), t('saturday')
  ];

  if (daysOfWeek.length === 7) return t('everyday');
  if (daysOfWeek.length === 5 && daysOfWeek.every(day => day >= 1 && day <= 5)) {
    return t('weekdays');
  }
  if (daysOfWeek.length === 2 && daysOfWeek.includes(0) && daysOfWeek.includes(6)) {
    return t('weekends');
  }
  return daysOfWeek.map(day => dayNames[day]).join(', ');
};

/**
 * Format time range for display
 * @param {string} startTime - Start time in HH:mm format
 * @param {string} endTime - End time in HH:mm format
 * @returns {string} - Formatted time range
 */
export const formatTimeRange = (startTime, endTime) => {
  return `${startTime} - ${endTime}`;
};

/**
 * Get language name from language code
 * @param {string} code - Language code
 * @param {Array} languages - Available languages array
 * @returns {string} - Language name
 */
export const getLanguageName = (code, languages) => {
  const lang = languages.find(l => l.code === code);
  return lang ? lang.nativeName : code;
};