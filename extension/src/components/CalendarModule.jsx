import React, { useState, useEffect, useRef } from 'react';
import { debugLogger } from '../utils/debug';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coffee,
  Users,
  Sparkles,
  Gift,
  TreePine,
  Sun,
  Moon,
  Plus
} from 'lucide-react';
import { useTranslation } from '../hooks/useTranslation';
import {
  getHolidaysByYear,
  getTodayHoliday,
  getNextHoliday,
  getWorkdayType,
  FIXED_HOLIDAYS
} from '../utils/singaporeHolidays';
import { Solar } from 'lunar-typescript';
import { getAlmanacForDate, formatAlmanacItems, getAlmanacSuggestion } from '../utils/almanac';

const CalendarModule = ({ onDateClick, getEventsForDate, eventColor = 'blue' }) => {
  const { t, currentLanguage } = useTranslation();
  const [currentDate, setCurrentDate] = useState(new Date());
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState(new Date());

  // 年月选择状态
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1);

  // 弹窗选择器状态
  const [showYearPicker, setShowYearPicker] = useState(false);
  const [showMonthPicker, setShowMonthPicker] = useState(false);

  // 年份浏览状态
  const [yearDisplayStart, setYearDisplayStart] = useState(new Date().getFullYear() - 12);
  const [yearDisplayEnd, setYearDisplayEnd] = useState(new Date().getFullYear() + 12);

  // 弹窗定位refs
  const monthButtonRef = useRef(null);
  const yearButtonRef = useRef(null);

  // Todo确认弹框状态
  const [showTodoConfirm, setShowTodoConfirm] = useState(false);
  const [selectedTodoDate, setSelectedTodoDate] = useState(null);
  const [clickPosition, setClickPosition] = useState({ x: 0, y: 0 });

  const [todayHoliday, setTodayHoliday] = useState(null);
  const [nextHoliday, setNextHoliday] = useState(null);
  const [holidays, setHolidays] = useState([]);
  const [lunarData, setLunarData] = useState({});
  const [almanacData, setAlmanacData] = useState({});

  // 初始化日历数据和阴历信息
  useEffect(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();

    // 获取当月的假期（包括固定日期和特别计算的假期）
    const allHolidays = getHolidaysByYear(year);
    const monthHolidays = allHolidays.filter(holiday =>
      holiday.month === month + 1
    );

    setHolidays(monthHolidays);
    setTodayHoliday(getTodayHoliday());
    setNextHoliday(getNextHoliday());

    // 生成当月的阴历数据
    generateLunarDataForMonth();
    // 生成当月的黄历数据
    generateAlmanacDataForMonth();
  }, [currentMonth]);

  // 生成当月阴历数据
  const generateLunarDataForMonth = () => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const newLunarData = {};

    for (let day = 1; day <= daysInMonth; day++) {
      try {
        const solar = Solar.fromYmd(year, month + 1, day);
        const lunar = solar.getLunar();

        // 安全地获取农历信息
        let lunarInfo = {
          lunarDay: '初一',
          lunarMonth: '正月',
          isLeapMonth: false,
          isBigMonth: false,
          lunarDateStr: '正月初一',
          ganzhi: '',
          zodiac: '',
          solarTerm: '',
          festivals: []
        };

        try {
          lunarInfo.lunarDay = lunar.getDayInChinese ? lunar.getDayInChinese() : '初一';
          lunarInfo.lunarMonth = lunar.getMonthInChinese ? lunar.getMonthInChinese() : '正月';
          lunarInfo.isBigMonth = lunar.getDayCount ? lunar.getDayCount() === 30 : false;
          lunarInfo.lunarDateStr = `${lunarInfo.lunarMonth}${lunarInfo.lunarDay}`;
          lunarInfo.zodiac = lunar.getYearShengXiao ? lunar.getYearShengXiao() : '';
          lunarInfo.solarTerm = solar.getJieQi ? solar.getJieQi() : '';
          lunarInfo.festivals = getFestivalsForDate(lunar);

          // 安全地获取闰月信息
          lunarInfo.isLeapMonth = lunar.isLeap ? lunar.isLeap() : false;

          // 获取干支信息
          const yearGanzhi = lunar.getYearInGanZhi ? lunar.getYearInGanZhi() : '';
          const monthGanzhi = lunar.getMonthInGanZhi ? lunar.getMonthInGanZhi() : '';
          const dayGanzhi = lunar.getDayInGanZhi ? lunar.getDayInGanZhi() : '';
          lunarInfo.ganzhi = `${yearGanzhi} ${monthGanzhi} ${dayGanzhi}`;
        } catch (e) {
          debugLogger.warn(`获取农历数据失败 (${year}-${month + 1}-${day}):`, e);
        }

        newLunarData[day] = lunarInfo;
      } catch (e) {
        debugLogger.warn(`生成农历数据失败 (${year}-${month + 1}-${day}):`, e);
        // 提供默认值
        newLunarData[day] = {
          lunarDay: '初一',
          lunarMonth: '正月',
          isLeapMonth: false,
          isBigMonth: false,
          lunarDateStr: '正月初一',
          ganzhi: '',
          zodiac: '',
          solarTerm: '',
          festivals: []
        };
      }
    }

    setLunarData(newLunarData);
  };

  // 获取节日信息
  const getFestivalsForDate = (lunar) => {
    const festivals = [];

    try {
      // 获取传统节日
      if (lunar.getFestivals) {
        const festivalsData = lunar.getFestivals();
        if (festivalsData && festivalsData.length > 0) {
          festivalsData.forEach(festival => {
            if (festival) festivals.push(festival);
          });
        }
      }

      // 获取其他节日
      if (lunar.getOtherFestivals) {
        const otherFestivals = lunar.getOtherFestivals();
        if (otherFestivals && otherFestivals.length > 0) {
          otherFestivals.forEach(festival => {
            if (festival) festivals.push(festival);
          });
        }
      }
    } catch (e) {
      debugLogger.warn('获取节日信息失败:', e);
    }

    return festivals;
  };

  // 生成当月黄历数据
  const generateAlmanacDataForMonth = () => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const newAlmanacData = {};

    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(year, month, day);
      const almanac = getAlmanacForDate(date);
      newAlmanacData[day] = almanac;
    }

    setAlmanacData(newAlmanacData);
  };

  // 获取当月的天数
  const getDaysInMonth = (date) => {
    return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  };

  // 获取当月第一天是星期几
  const getFirstDayOfMonth = (date) => {
    return new Date(date.getFullYear(), date.getMonth(), 1).getDay();
  };

  // 生成日历网格
  const generateCalendarDays = () => {
    const daysInMonth = getDaysInMonth(currentMonth);
    const firstDay = getFirstDayOfMonth(currentMonth);
    const days = [];

    // 添加前导空白天数
    for (let i = 0; i < firstDay; i++) {
      days.push(null);
    }

    // 添加当月的天数
    for (let day = 1; day <= daysInMonth; day++) {
      days.push(day);
    }

    return days;
  };

  // 切换月份
  const changeMonth = (direction) => {
    setCurrentMonth(prev => {
      const newDate = new Date(prev);
      if (direction === 'prev') {
        newDate.setMonth(prev.getMonth() - 1);
      } else {
        newDate.setMonth(prev.getMonth() + 1);
      }
      return newDate;
    });
  };

  // 切换到今天
  const goToToday = () => {
    const today = new Date();
    setCurrentMonth(today);
    setSelectedDate(today);
    setSelectedYear(today.getFullYear());
    setSelectedMonth(today.getMonth() + 1);
  };

  // 处理年份输入
  const handleYearChange = (year) => {
    const newYear = validateYear(year);
    setSelectedYear(newYear);
    const newDate = new Date(currentMonth);
    newDate.setFullYear(newYear);
    setCurrentMonth(newDate);
  };

  // 处理年份输入框变化
  const handleYearInputChange = (e) => {
    const value = e.target.value;
    setSelectedYear(value); // 允许临时输入非数字值，稍后在blur时验证
  };

  // 处理输入框失去焦点
  const handleYearInputBlur = () => {
    const validYear = validateYear(selectedYear);
    if (validYear !== parseInt(selectedYear)) {
      setSelectedYear(validYear);
      const newDate = new Date(currentMonth);
      newDate.setFullYear(validYear);
      setCurrentMonth(newDate);
    }
  };

  // 处理月份选择
  const handleMonthChange = (month) => {
    const newMonth = parseInt(month);
    setSelectedMonth(newMonth);
    const newDate = new Date(currentMonth);
    newDate.setMonth(newMonth - 1);
    setCurrentMonth(newDate);
  };

  // 同步年月选择状态
  useEffect(() => {
    setSelectedYear(currentMonth.getFullYear());
    setSelectedMonth(currentMonth.getMonth() + 1);
  }, [currentMonth]);

  // 年份输入验证和限制
  const validateYear = (year) => {
    const numYear = parseInt(year);
    if (isNaN(numYear)) return new Date().getFullYear();
    if (numYear < 1900) return 1900;
    if (numYear > 2100) return 2100;
    return numYear;
  };

  // 年份增减处理
  const adjustYear = (increment) => {
    const newYear = validateYear(selectedYear + increment);
    setSelectedYear(newYear);
    const newDate = new Date(currentMonth);
    newDate.setFullYear(newYear);
    setCurrentMonth(newDate);
  };

  // 生成年份网格数据（动态范围）
  const generateYearGrid = () => {
    const years = [];
    for (let year = yearDisplayStart; year <= yearDisplayEnd; year++) {
      years.push(year);
    }
    return years;
  };

  // 年份范围导航
  const navigateYearRange = (direction) => {
    const span = yearDisplayEnd - yearDisplayStart + 1; // 当前显示的年份数量
    if (direction === 'prev') {
      setYearDisplayStart(prev => Math.max(1900, prev - span));
      setYearDisplayEnd(prev => Math.max(1900 + span - 1, prev - span));
    } else {
      setYearDisplayStart(prev => Math.min(2100 - span + 1, prev + span));
      setYearDisplayEnd(prev => Math.min(2100, prev + span));
    }
  };

  // 生成年份范围数据（用于更多年份选择）
  const generateYearRange = (startYear, endYear) => {
    const years = [];
    for (let year = startYear; year <= endYear; year++) {
      years.push(year);
    }
    return years;
  };

  // 处理年份选择（从弹窗）
  const handleYearSelect = (year) => {
    setSelectedYear(year);
    const newDate = new Date(currentMonth);
    newDate.setFullYear(year);
    setCurrentMonth(newDate);
    setShowYearPicker(false);
  };

  // 处理月份选择（从弹窗）
  const handleMonthSelect = (month) => {
    setSelectedMonth(month);
    const newDate = new Date(currentMonth);
    newDate.setMonth(month - 1);
    setCurrentMonth(newDate);
    setShowMonthPicker(false);
  };

  // 生成月份选项
  const generateMonthOptions = () => {
    return Array.from({ length: 12 }, (_, i) => i + 1);
  };

  // 获取月份名称
  const getMonthName = (month) => {
    const monthNames = t('monthNames', []);
    return monthNames[month - 1] || `${month}`;
  };

  // 获取指定日期的假期信息
  const getHolidayForDate = (day) => {
    if (!day) return null;
    return holidays.find(holiday => holiday.day === day);
  };

  // 获取工作日类型
  const getWorkdayTypeForDate = (day) => {
    if (!day) return 'empty';
    const date = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), day);
    return getWorkdayType(date);
  };

  // 获取当前语言环境下的星期数组
  const getWeekdaysArray = () => {
    // 使用简单的语言映射，避免依赖复杂的翻译系统
    if (currentLanguage === 'zh') {
      return ['日', '一', '二', '三', '四', '五', '六'];
    } else {
      return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    }
  };

  // 获取星期几的名称（支持国际化）
  const getWeekdayName = (dayIndex) => {
    const weekdays = getWeekdaysArray();
    return weekdays[dayIndex];
  };

  const calendarDays = generateCalendarDays();
  // 获取星期数组
  const weekDays = getWeekdaysArray();
  const monthNames = [
    '一月', '二月', '三月', '四月', '五月', '六月',
    '七月', '八月', '九月', '十月', '十一月', '十二月'
  ];

  // 年度信息计算函数
  const isLeapYear = (year) => {
    return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
  };

  const getDayOfYear = (date) => {
    const start = new Date(date.getFullYear(), 0, 0);
    const diff = date - start;
    const oneDay = 1000 * 60 * 60 * 24;
    return Math.floor(diff / oneDay);
  };

  const getWeekOfYear = (date) => {
    const start = new Date(date.getFullYear(), 0, 1);
    const diff = date - start;
    const oneDay = 1000 * 60 * 60 * 24;
    const dayOfYear = Math.floor(diff / oneDay);
    return Math.ceil((dayOfYear + start.getDay() + 1) / 7);
  };

  const getYearProgressPercentage = (date) => {
    const dayOfYear = getDayOfYear(date);
    const totalDays = isLeapYear(date.getFullYear()) ? 366 : 365;
    return (dayOfYear / totalDays) * 100;
  };

  // 日历日期样式
  const getDayStyles = (day) => {
    if (!day) return 'bg-gray-50 dark:bg-gray-800';

    const today = new Date();
    const isToday =
      day === today.getDate() &&
      currentMonth.getMonth() === today.getMonth() &&
      currentMonth.getFullYear() === today.getFullYear();

    const isSelected =
      day === selectedDate.getDate() &&
      currentMonth.getMonth() === selectedDate.getMonth() &&
      currentMonth.getFullYear() === selectedDate.getFullYear();

    const holiday = getHolidayForDate(day);
    const workdayType = getWorkdayTypeForDate(day);

    let styles = 'cursor-pointer transition-all duration-200 relative ';

    if (isToday) {
      styles += 'bg-blue-500 text-white hover:bg-blue-600 ';
    } else if (isSelected) {
      styles += 'bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 ';
    } else if (holiday) {
      styles += 'bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-200 hover:bg-red-200 dark:hover:bg-red-900/40 ';
    } else if (workdayType === 'weekend') {
      styles += 'bg-orange-50 dark:bg-orange-900/20 text-orange-700 dark:text-orange-300 hover:bg-orange-100 dark:hover:bg-orange-900/30 ';
    } else {
      styles += 'bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-800 ';
    }

    return styles;
  };

  const getSelectedDateInfo = () => {
    if (!selectedDate) return null;

    try {
      const solar = Solar.fromYmd(selectedDate.getFullYear(), selectedDate.getMonth() + 1, selectedDate.getDate());
      const lunar = solar.getLunar();
      const almanac = getAlmanacForDate(selectedDate);

      // 安全地获取农历信息
      let lunarYear = '二〇二四';
      let lunarMonth = '正月';
      let lunarDay = '初一';
      let yearGanzhi = '甲辰';
      let monthGanzhi = '丙寅';
      let dayGanzhi = '丁酉';
      let timeGanzhi = '丁酉';
      let zodiac = '龙';
      let solarTerm = '';
      let isLeapMonth = false;
      let isBigMonth = false;
      let festivals = [];

      try {
        lunarYear = lunar.getYearInChinese ? lunar.getYearInChinese() : '二〇二四';
        lunarMonth = lunar.getMonthInChinese ? lunar.getMonthInChinese() : '正月';
        lunarDay = lunar.getDayInChinese ? lunar.getDayInChinese() : '初一';
        yearGanzhi = lunar.getYearInGanZhi ? lunar.getYearInGanZhi() : '甲辰';
        monthGanzhi = lunar.getMonthInGanZhi ? lunar.getMonthInGanZhi() : '丙寅';
        dayGanzhi = lunar.getDayInGanZhi ? lunar.getDayInGanZhi() : '丁酉';
        timeGanzhi = lunar.getTimeInGanZhi ? lunar.getTimeInGanZhi() : '丁酉';
        zodiac = lunar.getYearShengXiao ? lunar.getYearShengXiao() : '龙';
        solarTerm = solar.getJieQi ? solar.getJieQi() : '';
        isLeapMonth = lunar.isLeap ? lunar.isLeap() : false;
        isBigMonth = lunar.getDayCount ? lunar.getDayCount() === 30 : false;
        festivals = getFestivalsForDate(lunar);
      } catch (e) {
        debugLogger.warn('获取选中日期农历信息失败:', e);
      }

      return {
        lunarDate: `${lunarYear}年${lunarMonth}${lunarDay}`,
        ganzhi: `${yearGanzhi} ${monthGanzhi} ${dayGanzhi} ${timeGanzhi}`,
        zodiac: `${zodiac}年`,
        solarTerm: solarTerm,
        lunarMonth: lunarMonth,
        lunarDay: lunarDay,
        isLeapMonth: isLeapMonth,
        isBigMonth: isBigMonth,
        festivals: festivals,
        // 黄历信息
        suitable: almanac.suitable || [],
        unsuitable: almanac.unsuitable || [],
        almanacSuggestion: getAlmanacSuggestion(almanac)
      };
    } catch (e) {
      debugLogger.error('获取选中日期信息失败:', e);
      return null;
    }
  };

  const selectedDateInfo = getSelectedDateInfo();

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6">
      {/* 头部 - 月份控制 */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center space-x-3">
          <CalendarIcon className="w-6 h-6 text-wa-green" />
          <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100">
            {t('calendarModule')}
          </h2>
        </div>
        <div className="flex items-center space-x-2">
          <button
            onClick={goToToday}
            className="px-3 py-1 text-sm bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 rounded-lg hover:bg-blue-200 dark:hover:bg-blue-800 transition-colors"
          >
            {t('today', 'Today')}
          </button>
          <div className="flex items-center space-x-2">
            

            {/* 年月选择器 */}
            <div className="flex items-center space-x-1">
              <button
                onClick={() => changeMonth('prev')}
                className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded transition-colors"
              >
                <ChevronLeft size={16} className="text-gray-600 dark:text-gray-400" />
              </button>
              {/* 月份选择器 */}
              <button
                ref={monthButtonRef}
                onClick={() => setShowMonthPicker(!showMonthPicker)}
                className="px-3 py-1 text-sm font-medium bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-900 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:focus:ring-blue-400 transition-colors min-w-[60px]"
              >
                {getMonthName(selectedMonth)}
                <ChevronRight
                  size={12}
                  className={`inline-block ml-1 transition-transform ${showMonthPicker ? 'rotate-90' : ''}`}
                />
              </button>
              <button
                onClick={() => changeMonth('next')}
                className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded transition-colors"
              >
                <ChevronRight size={16} className="text-gray-600 dark:text-gray-400" />
              </button>
 
            </div>
            {/* 年份选择器 */}
            <div className="flex items-center space-x-1">
              <button
                onClick={() => adjustYear(-1)}
                className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded transition-colors"
                title="Previous Year"
              >
                <ChevronLeft size={16} className="text-gray-600 dark:text-gray-400" />
              </button>
              <button
                ref={yearButtonRef}
                onClick={() => setShowYearPicker(!showYearPicker)}
                className="px-3 py-1 text-sm font-medium bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-900 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:focus:ring-blue-400 transition-colors min-w-[50px]"
              >
                {selectedYear}
                <ChevronRight
                  size={12}
                  className={`inline-block ml-1 transition-transform ${showYearPicker ? 'rotate-90' : ''}`}
                />
              </button>
              <button
                onClick={() => adjustYear(1)}
                className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded transition-colors"
                title="Next Year"
              >
                <ChevronRight size={16} className="text-gray-600 dark:text-gray-400" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 主要内容区域 */}
      <div className="flex flex-col md:flex-row gap-6">
        {/* 左侧 - 日历主体 */}
        <div className="flex-[6] min-w-0">
          {/* 图例 - 在星期标题右上方 */}
          <div className="flex justify-end mb-2">
            <div className="flex items-center space-x-4 text-xs">
              <div className="flex items-center space-x-1">
                <div className="w-3 h-3 bg-red-100 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded"></div>
                <span className="text-gray-600 dark:text-gray-400">{t('holiday')}</span>
              </div>
              <div className="flex items-center space-x-1">
                <div className="w-3 h-3 bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded"></div>
                <span className="text-gray-600 dark:text-gray-400">{t('weekend')}</span>
              </div>
              <div className="flex items-center space-x-1">
                <div className="w-3 h-3 bg-blue-500 rounded"></div>
                <span className="text-gray-600 dark:text-gray-400">{t('today')}</span>
              </div>
            </div>
          </div>

          {/* 日历主体 - 星期标题和日期网格合并 */}
          <div className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
            {/* 星期标题 */}
            <div className="grid grid-cols-7 bg-gray-50 dark:bg-gray-800">
              {weekDays.map((day, index) => (
                <div
                  key={index}
                  className={`py-3 text-center text-sm font-medium border-b border-r border-gray-200 dark:border-gray-700 ${
                    index === 0 || index === 6
                      ? 'text-orange-700 dark:text-orange-300 bg-orange-50 dark:bg-orange-900/20'
                      : 'text-gray-700 dark:text-gray-300'
                  } ${index === 6 ? 'border-r-0' : ''}`}
                >
                  {day}
                </div>
              ))}
            </div>

            {/* 日期网格 - 每个格子显示阳历和阴历 */}
            <div className="grid grid-cols-7">
            {calendarDays.map((day, index) => {
              const holiday = getHolidayForDate(day);
              const workdayType = getWorkdayTypeForDate(day);
              const lunarInfo = lunarData[day];
              const hasFestival = day && lunarInfo && (lunarInfo.solarTerm || lunarInfo.festivals.length > 0);

              return (
                <div
                  key={index}
                  className={`aspect-square flex flex-col items-center justify-center border-r border-b border-gray-200 dark:border-gray-700 relative ${
                    day ? getDayStyles(day) : 'bg-gray-50 dark:bg-gray-800'
                  } ${(index + 1) % 7 === 0 ? 'border-r-0' : ''} ${index >= calendarDays.length - 1 ? 'border-b-0' : ''}`}
                  onClick={(e) => {
                  if (day) {
                    const selectedDateObj = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), day);
                    setSelectedDate(selectedDateObj);
                    // 如果有todo事件回调，显示确认弹框
                    if (onDateClick) {
                      setSelectedTodoDate(selectedDateObj);
                      // 记录点击位置，用于定位弹层
                      const rect = e.currentTarget.getBoundingClientRect();
                      setClickPosition({
                        x: rect.right + 10,
                        y: rect.top
                      });
                      setShowTodoConfirm(true);
                    }
                  }
                }}
                >
                  {/* 假期标记 - 真正的右上角位置 */}
                  {holiday && (
                    <div className="absolute top-1 right-1 group">
                      <div className="w-2 h-2 bg-red-500 rounded-full cursor-help"></div>
                      {/* 根据日期位置调整tooltip方向 */}
                      {index % 7 < 3 ? (
                        // 左侧日期 (周一到周三)，tooltip显示在右侧
                        <div className="absolute invisible group-hover:visible bg-gray-900 text-white text-xs rounded py-1 px-2 z-10 whitespace-nowrap -top-8 left-full ml-2">
                          <div className="font-medium">{holiday.nameZh || holiday.name}</div>
                          <div className="text-gray-300 text-xs">{holiday.name}</div>
                          <div className="absolute top-2 left-0 transform -translate-x-1/2 rotate-45 w-2 h-2 bg-gray-900"></div>
                        </div>
                      ) : (
                        // 右侧日期 (周四到周日)，tooltip显示在左侧
                        <div className="absolute invisible group-hover:visible bg-gray-900 text-white text-xs rounded py-1 px-2 z-10 whitespace-nowrap -top-8 right-full mr-2">
                          <div className="font-medium">{holiday.nameZh || holiday.name}</div>
                          <div className="text-gray-300 text-xs">{holiday.name}</div>
                          <div className="absolute top-2 right-0 transform translate-x-1/2 rotate-45 w-2 h-2 bg-gray-900"></div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* 阳历日期 */}
                  <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
                    {day}
                  </div>

                  {/* 阴历日期 - 有节日时不显示 */}
                  {day && lunarInfo && !hasFestival && (
                    <div className="text-xs text-gray-600 dark:text-gray-400 mt-1">
                      {lunarInfo.lunarDay}
                    </div>
                  )}

                  {/* 节气或节日标记 - 移到下方 */}
                  {hasFestival && (
                    <div className="text-xs text-red-600 dark:text-red-400 leading-none mt-1">
                      {lunarInfo.solarTerm || (lunarInfo.festivals[0] && lunarInfo.festivals[0].slice(0, 2))}
                    </div>
                  )}
                  {/* Todo事件指示器 - 左上角小圆点 */}
                  {day && getEventsForDate && (
                    (() => {
                      const dateObj = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), day);
                      const events = getEventsForDate(dateObj);
                      return events.length > 0 && (
                        <div className="absolute top-1 left-1 group">
                          <div
                            className="w-2 h-2 rounded-full cursor-pointer"
                            style={{
                              backgroundColor: eventColor === 'purple' ? '#a855f7' :
                                             eventColor === 'blue' ? '#3b82f6' :
                                             eventColor === 'green' ? '#10b981' : '#6b7280'
                            }}
                          ></div>
                        
                          {/* Tooltip - 复用节假期的智能定位逻辑 */}
                          <div className="absolute invisible group-hover:visible z-10">
                            {index % 7 < 3 ? (
                              // 左侧日期 (周一到周三)，tooltip显示在右侧
                              <div className="absolute invisible max-w-[150px] group-hover:visible bg-gray-900 text-white text-xs rounded py-1 px-2 z-10 whitespace-nowrap -top-8 left-full ml-2">
                                <div className="font-medium">
                                  {events.length} {events.length > 1 ? (t('todos') || 'todos') : (t('todo') || 'todo')}
                                </div>
                                <div className="absolute top-2 left-0 transform -translate-x-1/2 rotate-45 w-2 h-2 bg-gray-900"></div>
                              </div>
                            ) : (
                              // 右侧日期 (周四到周日)，tooltip显示在左侧
                              <div className="absolute invisible max-w-[150px] group-hover:visible bg-gray-900 text-white text-xs rounded py-1 px-2 z-10 whitespace-nowrap -top-8 right-full mr-2">
                                <div className="font-medium">
                                  {events.length} {events.length > 1 ? (t('todos') || 'todos') : (t('todo') || 'todo')}
                                </div>
                                <div className="text-gray-300 space-y-1">
                                  {events.map((e, i) => (
                                    <div key={i} className="truncate">• {e.title}</div>
                                  ))}
                                </div>
                                <div className="absolute top-2 right-0 transform translate-x-1/2 rotate-45 w-2 h-2 bg-gray-900"></div>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()
                  )}
                </div>
              );
            })}
            </div>
          </div>

          {/* 年度信息 */}
          <div className="mt-4 bg-gray-50 dark:bg-gray-800 rounded-lg p-4">
            <div className="space-y-3">
              {/* 年度统计信息 */}
              <div className="flex items-center justify-between text-sm">
                <div className="flex items-center space-x-4">
                  <span className="text-gray-600 dark:text-gray-400">
                    {t('yearProgress', 'Year Progress')}:
                  </span>
                  <div className="flex items-center space-x-2">
                    <span className="font-medium text-gray-900 dark:text-gray-100">
                      {t('dayOfYear', {
                        day: getDayOfYear(currentDate),
                        total: isLeapYear(currentDate.getFullYear()) ? 366 : 365
                      }, 'Day {day} of {total}')}
                    </span>
                    <span className="text-gray-400">•</span>
                    <span className="font-medium text-gray-900 dark:text-gray-100">
                      {t('weekOfYear', { week: getWeekOfYear(currentDate) }, 'Week {week}')}
                    </span>
                  </div>
                </div>
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  {t('currentYear', { year: currentDate.getFullYear() }, '{year}')}
                </span>
              </div>

              {/* 进度条 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-gray-600 dark:text-gray-400">
                    {t('yearCompletion', 'Year Completion')}
                  </span>
                  <span className="font-medium text-gray-900 dark:text-gray-100">
                    {getYearProgressPercentage(currentDate).toFixed(1)}%
                  </span>
                </div>
                <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2">
                  <div
                    className="bg-gradient-to-r from-blue-500 to-green-500 h-2 rounded-full transition-all duration-300"
                    style={{ width: `${getYearProgressPercentage(currentDate)}%` }}
                  ></div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 右侧 - 详细信息面板 */}
        <div className="flex-[4] w-full md:w-80 lg:w-96 space-y-4">
          {/* 当前选中日期信息 */}
          <div className="bg-gradient-to-r from-blue-50 to-purple-50 dark:from-blue-900/20 dark:to-purple-900/20 rounded-lg p-4">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-3 flex items-center">
              <CalendarIcon className="w-5 h-5 mr-2 text-blue-600 dark:text-blue-400" />
              {selectedDate.toLocaleDateString('zh-CN')}
              {selectedDate.toLocaleDateString() === new Date().toLocaleDateString() && (
                <span className="ml-2 text-sm text-green-600 dark:text-green-400">({t('today')})</span>
              )}
            </h3>

            {selectedDateInfo && (
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-gray-600 dark:text-gray-400">{t('lunarDate')}:</span>
                  <span className="font-medium text-gray-900 dark:text-gray-100">
                    {selectedDateInfo.lunarDate}
                  </span>
                </div>

                <div className="flex justify-between">
                  <span className="text-gray-600 dark:text-gray-400">{t('ganzhi')}:</span>
                  <span className="font-medium text-gray-900 dark:text-gray-100 text-xs">
                    {selectedDateInfo.ganzhi}
                  </span>
                </div>

                <div className="flex justify-between">
                  <span className="text-gray-600 dark:text-gray-400">{t('zodiac')}:</span>
                  <span className="font-medium text-gray-900 dark:text-gray-100">
                    {selectedDateInfo.zodiac}
                  </span>
                </div>

                {selectedDateInfo.solarTerm && (
                  <div className="flex justify-between">
                    <span className="text-gray-600 dark:text-gray-400">{t('solarTerm')}:</span>
                    <span className="font-medium text-red-600 dark:text-red-400">
                      {selectedDateInfo.solarTerm}
                    </span>
                  </div>
                )}

                {selectedDateInfo.festivals.length > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-600 dark:text-gray-400">{t('festivals')}:</span>
                    <span className="font-medium text-red-600 dark:text-red-400 text-xs">
                      {selectedDateInfo.festivals.join(', ')}
                    </span>
                  </div>
                )}

                {/* 黄历宜忌信息 */}
                {(selectedDateInfo.suitable.length > 0 || selectedDateInfo.unsuitable.length > 0) && (
                  <div className="pt-3 border-t border-gray-200 dark:border-gray-600">
                    <div className="space-y-2">
                      {selectedDateInfo.suitable.length > 0 && (
                        <div>
                          <span className="text-green-600 dark:text-green-400 font-medium text-xs">宜:</span>
                          <div className="text-xs text-gray-700 dark:text-gray-300 mt-1 break-words">
                            {formatAlmanacItems(selectedDateInfo.suitable)}
                          </div>
                        </div>
                      )}
                      {selectedDateInfo.unsuitable.length > 0 && (
                        <div>
                          <span className="text-red-600 dark:text-red-400 font-medium text-xs">忌:</span>
                          <div className="text-xs text-gray-700 dark:text-gray-300 mt-1 break-words">
                            {formatAlmanacItems(selectedDateInfo.unsuitable)}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 下一个假期 */}
          <div className="bg-gradient-to-r from-yellow-50 to-orange-50 dark:from-yellow-900/20 dark:to-orange-900/20 rounded-lg p-4">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-3 flex items-center">
              <Gift className="w-5 h-5 mr-2 text-orange-600 dark:text-orange-400" />
              {t('nextHoliday')}
            </h3>

            {nextHoliday ? (
              <div className="space-y-2 text-sm">
                <div>
                  <p className="font-medium text-gray-900 dark:text-gray-100">
                    {nextHoliday.nameZh || nextHoliday.name}
                  </p>
                  <p className="text-gray-600 dark:text-gray-400">
                    {nextHoliday.name}
                  </p>
                  <p className="text-gray-600 dark:text-gray-400">
                    {nextHoliday.dateString}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {t('noUpcomingHolidays', 'No upcoming holidays')}
              </p>
            )}
          </div>
        </div>

      </div>

      {/* 底部信息 */}
      <div className="mt-6 text-center text-xs text-gray-500 dark:text-gray-400">
        <p>{t('singaporeHolidays')} • {t('includesLunarCalculation')}</p>
        <p>{t('currentDisplay')}: {t('monthYearFormat', {
            year: currentDate.getFullYear(),
            month: currentDate.getMonth() + 1
          })}</p>
      </div>

      {/* 月份选择弹窗 */}
      {showMonthPicker && monthButtonRef.current && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50" onClick={() => setShowMonthPicker(false)}>
          <div
            className="absolute bg-white dark:bg-gray-800 rounded-lg shadow-xl p-4 min-w-[200px]"
            style={{
              top: `${monthButtonRef.current.getBoundingClientRect().bottom + window.scrollY + 4}px`,
              left: `${monthButtonRef.current.getBoundingClientRect().left + window.scrollX}px`
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-2">
              {t('selectMonth', 'Select Month')}
            </h3>
            <div className="grid grid-cols-3 gap-1">
              {generateMonthOptions().map(month => (
                <button
                  key={month}
                  onClick={() => handleMonthSelect(month)}
                  className={`p-2 text-xs font-medium rounded transition-colors ${
                    selectedMonth === month
                      ? 'bg-blue-500 text-white'
                      : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                  }`}
                >
                  {getMonthName(month)}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 年份选择弹窗 */}
      {showYearPicker && yearButtonRef.current && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50" onClick={() => setShowYearPicker(false)}>
          <div
            className="absolute bg-white dark:bg-gray-800 rounded-lg shadow-xl p-4 min-w-[280px] max-h-[60vh] overflow-y-auto"
            style={{
              top: `${yearButtonRef.current.getBoundingClientRect().bottom + window.scrollY + 4}px`,
              left: `${Math.max(10, Math.min(window.innerWidth - 290, yearButtonRef.current.getBoundingClientRect().left + window.scrollX - 140))}px`
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-3">
              {t('selectYear', 'Select Year')}
            </h3>

            {/* 年份范围导航 */}
            <div className="flex items-center justify-between mb-3">
              <button
                onClick={() => navigateYearRange('prev')}
                disabled={yearDisplayStart <= 1900}
                className={`p-1 rounded transition-colors ${
                  yearDisplayStart <= 1900
                    ? 'text-gray-300 dark:text-gray-600 cursor-not-allowed'
                    : 'hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-400'
                }`}
                title="Previous Years"
              >
                <ChevronLeft size={16} />
              </button>
              <span className="text-xs text-gray-600 dark:text-gray-400">
                {yearDisplayStart} - {yearDisplayEnd}
              </span>
              <button
                onClick={() => navigateYearRange('next')}
                disabled={yearDisplayEnd >= 2100}
                className={`p-1 rounded transition-colors ${
                  yearDisplayEnd >= 2100
                    ? 'text-gray-300 dark:text-gray-600 cursor-not-allowed'
                    : 'hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-400'
                }`}
                title="Next Years"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            {/* 年份网格 */}
            <div className="grid grid-cols-5 gap-1">
              {generateYearGrid().map(year => (
                <button
                  key={year}
                  onClick={() => handleYearSelect(year)}
                  className={`p-2 text-xs font-medium rounded transition-colors ${
                    selectedYear === year
                      ? 'bg-blue-500 text-white'
                      : year === new Date().getFullYear()
                      ? 'bg-green-100 dark:bg-green-900 text-green-700 dark:text-green-300 hover:bg-green-200 dark:hover:bg-green-800'
                      : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                  }`}
                >
                  {year}
                </button>
              ))}
            </div>

            {/* 快速跳转 */}
            <div className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-700">
              <div className="flex justify-between gap-1">
                <button
                  onClick={() => {
                    setYearDisplayStart(1900);
                    setYearDisplayEnd(1924);
                  }}
                  className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                >
                  1900s
                </button>
                <button
                  onClick={() => {
                    setYearDisplayStart(1950);
                    setYearDisplayEnd(1974);
                  }}
                  className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                >
                  1950s
                </button>
                <button
                  onClick={() => {
                    setYearDisplayStart(2000);
                    setYearDisplayEnd(2024);
                  }}
                  className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                >
                  2000s
                </button>
                <button
                  onClick={() => {
                    setYearDisplayStart(2050);
                    setYearDisplayEnd(2074);
                  }}
                  className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                >
                  2050s
                </button>
                <button
                  onClick={() => {
                    setYearDisplayStart(2075);
                    setYearDisplayEnd(2100);
                  }}
                  className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                >
                  2075-2100
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Todo添加浮层 - 在日期旁边显示 */}
      {showTodoConfirm && selectedTodoDate && (
        <>
          {/* 半透明背景（点击关闭） */}
          <div
            className="fixed inset-0 bg-black bg-opacity-20 z-40"
            onClick={() => {
              setShowTodoConfirm(false);
              setSelectedTodoDate(null);
            }}
          ></div>

          {/* 浮层面板 */}
          <div
            className="fixed bg-white dark:bg-gray-800 rounded-lg shadow-xl z-50 p-4 min-w-[280px] max-w-[320px]"
            style={{
              // 基于点击位置定位，但确保在视口内
              top: `${Math.min(clickPosition.y, window.innerHeight - 300)}px`,
              left: `${Math.min(clickPosition.x, window.innerWidth - 340)}px`,
              transform: clickPosition.x > window.innerWidth - 340 ? 'translateX(-100%)' : 'translateX(0)'
            }}
          >
            {/* 头部 */}
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                {t('addTodoForDate') || 'Add Todo?'}
              </h3>
              <button
                onClick={() => {
                  setShowTodoConfirm(false);
                  setSelectedTodoDate(null);
                }}
                className="p-1 rounded-md hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
              >
                <svg className="w-4 h-4 text-gray-500 dark:text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* 日期显示 */}
            <div className="mb-3 p-3 bg-purple-50 dark:bg-purple-900/20 rounded border border-purple-200 dark:border-purple-700">
              <div className="flex items-center space-x-2">
                <CalendarIcon size={16} className="text-purple-600 dark:text-purple-400" />
                <div>
                  <p className="text-xs font-medium text-gray-900 dark:text-gray-100">
                    {selectedTodoDate.toLocaleDateString('zh-CN', {
                      month: 'short',
                      day: 'numeric',
                      weekday: 'short'
                    })}
                  </p>
                  <p className="text-xs text-gray-600 dark:text-gray-400">
                    {selectedTodoDate.toLocaleDateString()}
                  </p>
                </div>
              </div>
            </div>

            {/* 确认信息 */}
            <p className="text-xs text-gray-600 dark:text-gray-400 mb-4">
              {t('addTodoConfirm', { date: selectedTodoDate.toLocaleDateString() }) ||
               `Add a todo for ${selectedTodoDate.toLocaleDateString()}?`}
            </p>

            {/* 操作按钮 */}
            <div className="flex space-x-2">
              <button
                onClick={() => {
                  if (onDateClick) {
                    onDateClick(selectedTodoDate);
                  }
                  setShowTodoConfirm(false);
                  setSelectedTodoDate(null);
                }}
                className="flex-1 px-3 py-2 bg-purple-600 text-white rounded-md hover:bg-purple-700 transition-colors text-sm font-medium"
              >
                <div className="flex items-center justify-center space-x-1">
                  <Plus size={14} />
                  <span>{t('confirm') || 'Confirm'}</span>
                </div>
              </button>
              <button
                onClick={() => {
                  setShowTodoConfirm(false);
                  setSelectedTodoDate(null);
                }}
                className="flex-1 px-3 py-2 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-md hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors text-sm font-medium"
              >
                {t('cancel') || 'Cancel'}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default CalendarModule;