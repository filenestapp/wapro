import { useState, useCallback, useEffect } from 'react';
import { db } from '../../../utils/database';
import type { DbContact, DbContactDailyStats, DbGlobalDailyStats } from '../../../types/whatsapp/database';
import { debugLogger } from '../../../utils/debug';
import { messageStatsService } from '../../../services/messageStatsService';

interface DateRange {
  start: Date;
  end: Date;
}

interface StatsSummary {
  totalReceived: number;
  totalReplied: number;
  avgReplyRate: number;
  avgResponseTime: number;
  totalSlowResponses: number;
  activeDays: number;
  dailyStats: Array<{
    date: string;
    receivedCount: number;
    repliedCount: number;
    replyRate: number;
    avgResponseTime: number;
    slowResponseCount: number;
  }>;
}

interface AlertState {
  isOpen: boolean;
  title: string;
  message: string;
  type: 'success' | 'warning' | 'error' | 'info';
}

interface ConfirmState {
  isOpen: boolean;
  title: string;
  message: string;
  contactId?: string;
  type: 'danger' | 'warning' | 'info';
}

export const useMessageStats = () => {
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState<StatsSummary>({
    totalReceived: 0,
    totalReplied: 0,
    avgReplyRate: 0,
    avgResponseTime: 0,
    totalSlowResponses: 0,
    activeDays: 0,
    dailyStats: []
  });
  const [dateRange, setDateRange] = useState<DateRange>(() => {
    // 默认近7天，从今天开始往前推7天
    const end = new Date();
    end.setHours(23, 59, 59, 999); // 设置为今天的结束时间

    const start = new Date();
    start.setDate(start.getDate() - 6); // 往前推6天（包括今天共7天）
    start.setHours(0, 0, 0, 0); // 设置为开始时间

    return { start, end };
  });
  const [selectedContactId, setSelectedContactId] = useState<string>('');
  const [contacts, setContacts] = useState<DbContact[]>([]);

  // Alert state
  const [alert, setAlert] = useState<AlertState>({
    isOpen: false,
    title: '',
    message: '',
    type: 'info'
  });

  // Confirm state
  const [confirm, setConfirm] = useState<ConfirmState>({
    isOpen: false,
    title: '',
    message: '',
    type: 'warning'
  });

  const showAlert = useCallback((title: string, message: string, type: 'success' | 'warning' | 'error' | 'info' = 'info') => {
    setAlert({ isOpen: true, title, message, type });
  }, []);

  const closeAlert = useCallback(() => {
    setAlert(prev => ({ ...prev, isOpen: false }));
  }, []);

  const showConfirm = useCallback((title: string, message: string, contactId?: string, type: 'danger' | 'warning' | 'info' = 'warning') => {
    setConfirm({ isOpen: true, title, message, contactId, type });
  }, []);

  const closeConfirm = useCallback(() => {
    setConfirm(prev => ({ ...prev, isOpen: false }));
  }, []);

  // 加载联系人选项
  useEffect(() => {
    const loadContacts = async () => {
      try {
        const allContacts = await db.contacts.toArray();
        const filteredContacts = allContacts.filter(c =>
          c.contactInfo?.id && (c.contactInfo.id.includes('@c.us') || c.contactInfo.id.includes('@lid'))
        );

        setContacts(filteredContacts);
      } catch (error) {
        debugLogger.error('Failed to load contacts:', error);
      }
    };

    loadContacts();
  }, []);

  // 加载统计数据
  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const startDate = dateRange.start.toISOString().split('T')[0];
      const endDate = dateRange.end.toISOString().split('T')[0];

      let dailyStats: Array<{
        date: string;
        receivedCount: number;
        repliedCount: number;
        replyRate: number;
        avgResponseTime: number;
        slowResponseCount: number;
      }>;

      if (selectedContactId) {
        // 加载特定联系人的统计 - 使用复合索引
        // 使用 between() 查询日期范围
        const contactStats = await db.contactDailyStats
          .where('[contactId+date]')
          .between([selectedContactId, startDate], [selectedContactId, endDate], true, true)
          .toArray();

        debugLogger.log(`Loaded ${contactStats.length} contact stats for ${selectedContactId} from ${startDate} to ${endDate}`);

        dailyStats = contactStats.map(stat => ({
          date: stat.date,
          receivedCount: stat.receivedCount,
          repliedCount: stat.repliedCount,
          replyRate: stat.replyRate,
          avgResponseTime: stat.avgResponseTime || 0,
          slowResponseCount: stat.slowResponseCount
        }));
      } else {
        // 加载全局统计 - 使用 globalDailyStats 表
        // date 是主键，需要用 where() 指定字段
        const globalStats = await db.globalDailyStats
          .where('date')
          .between(startDate, endDate, true, true)
          .toArray();

        debugLogger.log(`Loaded ${globalStats.length} global stats from ${startDate} to ${endDate}`);

        dailyStats = globalStats.map(stat => ({
          date: stat.date,
          receivedCount: stat.receivedCount,
          repliedCount: stat.repliedCount,
          replyRate: stat.replyRate,
          avgResponseTime: stat.avgResponseTime || 0,
          slowResponseCount: stat.slowResponseCount
        }));
      }

      // 计算汇总数据
      const totalReceived = dailyStats.reduce((sum, stat) => sum + stat.receivedCount, 0);
      const totalReplied = dailyStats.reduce((sum, stat) => sum + stat.repliedCount, 0);
      const avgReplyRate = totalReceived > 0 ? (totalReplied / totalReceived) * 100 : 0;

      // 计算平均响应时间
      const validResponseStats = dailyStats.filter(s => s.avgResponseTime && s.avgResponseTime > 0);
      const avgResponseTime = validResponseStats.length > 0
        ? validResponseStats.reduce((sum, s) => sum + (s.avgResponseTime || 0), 0) / validResponseStats.length
        : 0;

      const totalSlowResponses = dailyStats.reduce((sum, stat) => sum + stat.slowResponseCount, 0);
      const activeDays = dailyStats.length;

      setStats({
        totalReceived,
        totalReplied,
        avgReplyRate,
        avgResponseTime: Math.round(avgResponseTime),
        totalSlowResponses,
        activeDays,
        dailyStats: dailyStats.sort((a, b) => a.date.localeCompare(b.date))
      });
    } catch (error) {
      debugLogger.error('Failed to load message stats:', error);
    } finally {
      setLoading(false);
    }
  }, [dateRange, selectedContactId]);

  // 刷新数据
  const refresh = useCallback(() => {
    loadStats();
  }, [loadStats]);

  // 重置统计数据 - 显示确认对话框
  const resetStats = useCallback((contactId?: string) => {
    const title = contactId
      ? 'Reset Contact Statistics'
      : 'Reset All Statistics';
    const message = contactId
      ? 'Are you sure you want to reset statistics for this contact? This action cannot be undone.'
      : 'Are you sure you want to reset all message statistics? This will permanently delete all accumulated data. This action cannot be undone.';

    showConfirm(title, message, contactId, 'danger');
  }, [showConfirm]);

  // 处理确认重置
  const handleResetConfirm = useCallback(async () => {
    closeConfirm();
    setLoading(true);

    try {
      let result;

      if (confirm.contactId) {
        result = await messageStatsService.resetContactStats(confirm.contactId);
      } else {
        result = await messageStatsService.resetStats();
      }

      if (result.success) {
        debugLogger.log('Statistics reset successfully:', result.message);
        showAlert(
          'Success',
          result.message || 'Statistics reset successfully',
          'success'
        );
        // Reload data after reset
        await loadStats();
      } else {
        debugLogger.error('Failed to reset statistics:', result.message);
        showAlert(
          'Error',
          result.message || 'Failed to reset statistics',
          'error'
        );
      }
    } catch (error) {
      debugLogger.error('Error resetting statistics:', error);
      showAlert(
        'Error',
        'An error occurred while resetting statistics',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }, [confirm.contactId, closeConfirm, showAlert, loadStats]);

  // 当日期范围或联系人改变时重新加载
  useEffect(() => {
    loadStats();
  }, [loadStats]);

  return {
    loading,
    stats,
    dateRange,
    setDateRange,
    selectedContactId,
    setSelectedContactId,
    refresh,
    resetStats,
    contacts,
    // Alert state and handlers
    alert,
    closeAlert,
    // Confirm state and handlers
    confirm,
    closeConfirm,
    handleResetConfirm
  };
};
