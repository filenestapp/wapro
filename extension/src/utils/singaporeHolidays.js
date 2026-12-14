/**
 * 新加坡公共假期配置
 * 包括固定日期、农历假期和特别计算的假期
 *
 * 数据来源：
 * - 固定日期：新加坡政府官方公告
 * - 特别假期：新加坡人力部官网 (https://www.mom.gov.sg/employment-practices/public-holidays)
 * - 更新日期：2025年11月
 *
 * 使用说明：
 * - FIXED_HOLIDAYS: 固定日期的公共假期（如元旦、国庆日）
 * - LUNAR_HOLIDAYS: 基于农历的假期（需要农历计算库支持）
 * - SPECIAL_HOLIDAYS: 需要特别计算的假期（伊斯兰历、印度历等）
 *
 * 注意事项：
 * - 伊斯兰历假期每年会提前约11天
 * - 印度历假期日期也会变化
 * - 建议每年从新加坡人力部官网更新最新日期
 */

import { debugLogger } from '../utils/debug';

// 固定日期的公共假期
export const FIXED_HOLIDAYS = [
  { month: 1, day: 1, name: "New Year's Day", nameZh: "元旦", type: "public" },
  { month: 2, day: 6, name: "Lunar New Year's Eve", nameZh: "农历除夕", type: "public" },
  { month: 2, day: 7, name: "Lunar New Year", nameZh: "农历新年", type: "public" },
  { month: 2, day: 8, name: "Lunar New Year (Second Day)", nameZh: "农历新年(第二天)", type: "public" },
  { month: 3, day: 29, name: "Good Friday", nameZh: "耶稣受难日", type: "public" },
  { month: 5, day: 1, name: "Labour Day", nameZh: "劳动节", type: "public" },
  { month: 8, day: 9, name: "National Day", nameZh: "国庆日", type: "public" },
  { month: 12, day: 25, name: "Christmas Day", nameZh: "圣诞节", type: "public" }
];

// 农历相关的假期
export const LUNAR_HOLIDAYS = [
  { lunarMonth: 1, lunarDay: 1, name: "Lunar New Year", nameZh: "农历正月初一", type: "public" },
  { lunarMonth: 1, lunarDay: 2, name: "Lunar New Year (Second Day)", nameZh: "农历正月初二", type: "public" },
  { lunarMonth: 4, lunarDay: 15, name: "Vesak Day", nameZh: "卫塞节", type: "public" }, // 佛陀诞辰
  { lunarMonth: 8, lunarDay: 15, name: "Mid-Autumn Festival", nameZh: "中秋节", type: "observance" },
  { lunarMonth: 9, lunarDay: 9, name: "Hungry Ghost Festival", nameZh: "中元节", type: "observance" },
  { lunarMonth: 12, lunarDay: 30, name: "Lunar New Year's Eve", nameZh: "农历除夕", type: "public" }
];

// 需要特别计算的假期
export const SPECIAL_HOLIDAYS = [
  {
    name: "Hari Raya Puasa",
    nameZh: "开斋节",
    type: "public",
    // 已知日期（根据新加坡人力部官网）
    dates: {
      2025: { month: 3, day: 31 },
      2026: { month: 3, day: 21 }
    },
    // 伊斯兰历10月第1天（开斋节）
    description: "伊斯兰历10月第1天，标志斋月结束"
  },
  {
    name: "Hari Raya Haji",
    nameZh: "古尔邦节",
    type: "public",
    // 已知日期（根据新加坡人力部官网）
    dates: {
      2025: { month: 6, day: 7 },
      2026: { month: 5, day: 27 }
    },
    // 伊斯兰历12月第10天（宰牲节）
    description: "伊斯兰历12月第10天，纪念亚伯拉罕愿意献祭儿子"
  },
  {
    name: "Deepavali",
    nameZh: "屠妖节",
    type: "public",
    // 已知日期（根据新加坡人力部官网）
    dates: {
      2025: { month: 10, day: 20 },
      2026: { month: 11, day: 8 }
    },
    // 印度历7月新月日（光明节）
    description: "印度教光明节，标志正义战胜邪恶"
  }
];

/**
 * 获取特别计算假期的日期
 * @param {number} year 年份
 * @returns {Array} 包含日期的特别假期列表
 */
export function getSpecialHolidaysByYear(year) {
  const holidays = [];

  SPECIAL_HOLIDAYS.forEach(holiday => {
    if (holiday.dates && holiday.dates[year]) {
      const dateInfo = holiday.dates[year];
      const date = new Date(year, dateInfo.month - 1, dateInfo.day);
      holidays.push({
        ...holiday,
        date: date,
        dateString: formatDate(date),
        month: dateInfo.month,
        day: dateInfo.day
      });
    } else {
      // 对于没有预设日期的年份，使用近似计算或返回null
      // 这里可以添加更复杂的历法转换算法
      debugLogger.warn(`No date configured for ${holiday.name} in ${year}`);
    }
  });

  return holidays;
}

/**
 * 添加或更新特别假期的日期
 * @param {string} holidayName 假期名称
 * @param {number} year 年份
 * @param {number} month 月份 (1-12)
 * @param {number} day 日期
 */
export function updateSpecialHolidayDate(holidayName, year, month, day) {
  const holidayIndex = SPECIAL_HOLIDAYS.findIndex(h => h.name === holidayName);
  if (holidayIndex !== -1) {
    if (!SPECIAL_HOLIDAYS[holidayIndex].dates) {
      SPECIAL_HOLIDAYS[holidayIndex].dates = {};
    }
    SPECIAL_HOLIDAYS[holidayIndex].dates[year] = { month, day };
    debugLogger.log(`Updated ${holidayName} ${year}: ${month}/${day}`);
  } else {
    debugLogger.error(`Holiday ${holidayName} not found`);
  }
}

/**
 * 获取所有已配置的特别假期年份
 * @returns {Array} 年份列表
 */
export function getConfiguredYears() {
  const years = new Set();
  SPECIAL_HOLIDAYS.forEach(holiday => {
    if (holiday.dates) {
      Object.keys(holiday.dates).forEach(year => years.add(parseInt(year)));
    }
  });
  return Array.from(years).sort();
}

/**
 * 检查某年某月某日是否是公共假期
 * @param {number} year 年份
 * @param {number} month 月份 (1-12)
 * @param {number} day 日期
 * @returns {Object|null} 假期信息或null
 */
export function getHolidayByDate(year, month, day) {
  // 检查固定日期假期
  const fixedHoliday = FIXED_HOLIDAYS.find(
    holiday => holiday.month === month && holiday.day === day
  );

  if (fixedHoliday) {
    return fixedHoliday;
  }

  // 检查特别计算假期
  const specialHolidays = getSpecialHolidaysByYear(year);
  const specialHoliday = specialHolidays.find(
    holiday => holiday.month === month && holiday.day === day
  );

  if (specialHoliday) {
    return specialHoliday;
  }

  // 检查农历假期（需要lunar-typescript库）
  // 这里需要在实际使用时实现农历计算

  return null;
}

/**
 * 获取指定年份的所有公共假期
 * @param {number} year 年份
 * @returns {Array} 假期列表
 */
export function getHolidaysByYear(year) {
  const holidays = [];

  // 添加固定日期假期
  FIXED_HOLIDAYS.forEach(holiday => {
    const date = new Date(year, holiday.month - 1, holiday.day);
    holidays.push({
      ...holiday,
      date: date,
      dateString: formatDate(date)
    });
  });

  // 添加特别计算假期
  const specialHolidays = getSpecialHolidaysByYear(year);
  holidays.push(...specialHolidays);

  // 添加农历假期（需要实际计算）
  // 这里需要在实际使用时实现

  return holidays.sort((a, b) => a.date - b.date);
}

/**
 * 格式化日期
 * @param {Date} date 日期对象
 * @returns {string} 格式化的日期字符串
 */
function formatDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 检查今天是否是假期
 * @returns {Object|null} 今天的假期信息或null
 */
export function getTodayHoliday() {
  const now = new Date();
  return getHolidayByDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/**
 * 获取下一个即将到来的假期
 * @returns {Object|null} 下一个假期信息或null
 */
export function getNextHoliday() {
  const now = new Date();
  const currentYear = now.getFullYear();
  const holidays = getHolidaysByYear(currentYear);

  // 如果已经过了今年的某个假期，也要检查明年的
  const todayString = formatDate(now);

  for (const holiday of holidays) {
    if (holiday.dateString >= todayString) {
      return holiday;
    }
  }

  // 如果今年的假期都过了，返回明年的第一个假期
  const nextYearHolidays = getHolidaysByYear(currentYear + 1);
  return nextYearHolidays.length > 0 ? nextYearHolidays[0] : null;
}

/**
 * 获取工作日类型
 * @param {Date} date 日期
 * @returns {string} 工作日类型: 'workday', 'weekend', 'public_holiday'
 */
export function getWorkdayType(date) {
  const dayOfWeek = date.getDay();

  // 周末
  if (dayOfWeek === 0 || dayOfWeek === 6) {
    return 'weekend';
  }

  // 检查是否是公共假期
  const holiday = getHolidayByDate(
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate()
  );

  if (holiday) {
    return 'public_holiday';
  }

  return 'workday';
}