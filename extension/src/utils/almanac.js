/**
 * 黄历相关功能
 * 使用 lunar-typescript 库获取宜忌信息
 */

import { Solar } from 'lunar-typescript';
import { debugLogger } from '../utils/debug';

/**
 * 获取指定日期的黄历信息
 * @param {Date} date 公历日期
 * @returns {Object} 黄历信息
 */
export function getAlmanacForDate(date) {
  try {
    const solar = Solar.fromYmd(date.getFullYear(), date.getMonth() + 1, date.getDate());
    const lunar = solar.getLunar();

    // 安全地获取宜忌事项
    let dayYi = [];
    let dayJi = [];
    try {
      dayYi = lunar.getDayYi() || [];
      dayJi = lunar.getDayJi() || [];
    } catch (e) {
      debugLogger.warn('获取宜忌事项失败，使用默认值:', e);
      dayYi = [];
      dayJi = [];
    }

    // 安全地获取闰月信息
    let isLeapMonth = false;
    try {
      isLeapMonth = lunar.isLeap ? lunar.isLeap() : false;
    } catch (e) {
      debugLogger.warn('获取闰月信息失败:', e);
      isLeapMonth = false;
    }

    // 安全地获取干支信息
    let ganzhiData = {
      year: '',
      month: '',
      day: '',
      time: ''
    };
    try {
      ganzhiData = {
        year: lunar.getYearInGanZhi ? lunar.getYearInGanZhi() : '',
        month: lunar.getMonthInGanZhi ? lunar.getMonthInGanZhi() : '',
        day: lunar.getDayInGanZhi ? lunar.getDayInGanZhi() : '',
        time: lunar.getTimeInGanZhi ? lunar.getTimeInGanZhi() : ''
      };
    } catch (e) {
      debugLogger.warn('获取干支信息失败:', e);
    }

    // 安全地获取农历信息
    let lunarDateData = {
      year: '',
      month: '',
      day: '',
      isLeap: false,
      monthDays: 30
    };
    try {
      lunarDateData = {
        year: lunar.getYearInChinese ? lunar.getYearInChinese() : '',
        month: lunar.getMonthInChinese ? lunar.getMonthInChinese() : '',
        day: lunar.getDayInChinese ? lunar.getDayInChinese() : '',
        isLeap: isLeapMonth,
        monthDays: lunar.getDayCount ? lunar.getDayCount() : 30
      };
    } catch (e) {
      debugLogger.warn('获取农历信息失败:', e);
    }

    // 安全地获取其他信息
    let zodiac = '';
    let solarTerm = '';
    let festivals = { lunar: [], solar: [], other: [] };

    try {
      zodiac = lunar.getYearShengXiao ? lunar.getYearShengXiao() : '';
    } catch (e) {
      debugLogger.warn('获取生肖信息失败:', e);
    }

    try {
      solarTerm = solar.getJieQi ? solar.getJieQi() : '';
    } catch (e) {
      debugLogger.warn('获取节气信息失败:', e);
    }

    try {
      festivals = {
        lunar: lunar.getFestivals ? lunar.getFestivals() : [],
        solar: solar.getFestivals ? solar.getFestivals() : [],
        other: lunar.getOtherFestivals ? lunar.getOtherFestivals() : []
      };
    } catch (e) {
      debugLogger.warn('获取节日信息失败:', e);
    }

    return {
      // 宜忌事项
      suitable: Array.isArray(dayYi) ? dayYi : [],
      unsuitable: Array.isArray(dayJi) ? dayJi : [],

      // 其他黄历信息
      lunarDate: lunarDateData,

      // 干支信息
      ganzhi: ganzhiData,

      // 生肖
      zodiac: zodiac,

      // 星座
      constellation: solar.getXingZuo ? solar.getXingZuo() : '',

      // 节气
      solarTerm: solarTerm,

      // 节日
      festivals: festivals
    };
  } catch (error) {
    debugLogger.error('获取黄历信息失败:', error);
    return {
      suitable: [],
      unsuitable: [],
      lunarDate: null,
      ganzhi: null,
      zodiac: '',
      constellation: '',
      solarTerm: '',
      festivals: { lunar: [], solar: [], other: [] }
    };
  }
}

/**
 * 获取今日黄历
 * @returns {Object} 今日黄历信息
 */
export function getTodayAlmanac() {
  return getAlmanacForDate(new Date());
}

/**
 * 格式化宜忌事项显示
 * @param {Array} items 宜忌事项数组
 * @returns {string} 格式化后的字符串
 */
export function formatAlmanacItems(items) {
  if (!items || items.length === 0) {
    return '无';
  }

  return items.join('、');
}

/**
 * 根据黄历信息获取简单建议
 * @param {Object} almanac 黄历信息
 * @returns {string} 建议
 */
export function getAlmanacSuggestion(almanac) {
  if (!almanac || !almanac.suitable || !almanac.unsuitable) {
    return '今日诸事皆宜';
  }

  const suitable = almanac.suitable.slice(0, 3);
  const unsuitable = almanac.unsuitable.slice(0, 3);

  let suggestion = '';

  if (suitable.length > 0) {
    suggestion += `宜：${suitable.join('、')}`;
  }

  if (unsuitable.length > 0) {
    if (suggestion) suggestion += '；';
    suggestion += `忌：${unsuitable.join('、')}`;
  }

  return suggestion || '今日诸事皆宜';
}