import { useState, useCallback, useEffect } from 'react';
import { db } from '../../../utils/database';
import type { DbGlobalDailyStats } from '../../../types/whatsapp/database';
import { debugLogger } from '../../../utils/debug';

interface DailyStats {
  date: string;
  receivedCount: number;
  repliedCount: number;
  replyRate: number;
  avgResponseTime: number;
  slowResponseCount: number;
}

interface DashboardStatsData {
  totalReceived: number;
  totalReplied: number;
  avgReplyRate: number;
  avgResponseTime: number;
  totalSlowResponses: number;
  dailyStats: DailyStats[];
}

export const useDashboardStats = () => {
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState<DashboardStatsData>({
    totalReceived: 0,
    totalReplied: 0,
    avgReplyRate: 0,
    avgResponseTime: 0,
    totalSlowResponses: 0,
    dailyStats: []
  });

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      // 获取近7天的日期范围
      const end = new Date();
      end.setHours(23, 59, 59, 999);

      const start = new Date();
      start.setDate(start.getDate() - 6);
      start.setHours(0, 0, 0, 0);

      const startDate = start.toISOString().split('T')[0];
      const endDate = end.toISOString().split('T')[0];

      // 加载全局统计数据
      const globalStats = await db.globalDailyStats
        .where('date')
        .between(startDate, endDate, true, true)
        .toArray();

      debugLogger.log(`[Dashboard] Loaded ${globalStats.length} global stats from ${startDate} to ${endDate}`);

      const dailyStats: DailyStats[] = globalStats.map(stat => ({
        date: stat.date,
        receivedCount: stat.receivedCount,
        repliedCount: stat.repliedCount,
        replyRate: stat.replyRate,
        avgResponseTime: stat.avgResponseTime || 0,
        slowResponseCount: stat.slowResponseCount
      }));

      // 计算汇总数据
      const totalReceived = dailyStats.reduce((sum, stat) => sum + stat.receivedCount, 0);
      const totalReplied = dailyStats.reduce((sum, stat) => sum + stat.repliedCount, 0);
      const avgReplyRate = totalReceived > 0 ? (totalReplied / totalReceived) * 100 : 0;

      const validResponseStats = dailyStats.filter(s => s.avgResponseTime && s.avgResponseTime > 0);
      const avgResponseTime = validResponseStats.length > 0
        ? validResponseStats.reduce((sum, s) => sum + s.avgResponseTime, 0) / validResponseStats.length
        : 0;

      const totalSlowResponses = dailyStats.reduce((sum, stat) => sum + stat.slowResponseCount, 0);

      setStats({
        totalReceived,
        totalReplied,
        avgReplyRate,
        avgResponseTime: Math.round(avgResponseTime),
        totalSlowResponses,
        dailyStats: dailyStats.sort((a, b) => a.date.localeCompare(b.date))
      });
    } catch (error) {
      debugLogger.error('[Dashboard] Failed to load stats:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  // 组件挂载时加载数据
  useEffect(() => {
    loadStats();
  }, [loadStats]);

  return {
    stats,
    loading,
    refresh: loadStats
  };
};
