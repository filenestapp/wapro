import type { WAProDatabase } from '../schema';
import { debugLogger } from '../../../utils/debug';
import type { LogFn } from '../logger';

type Deps = { db: WAProDatabase; log: LogFn };

export const createStatsOps = ({ db, log }: Deps) => ({
  async getStats() {
    try {
      const [contactCount, messageCount, campaignCount] = await Promise.all([
        db.contacts.count().catch(() => 0),
        db.messages.toArray().then(msgs => msgs.filter(m => m.isActive !== false).length).catch(() => 0),
        db.campaigns.count().catch(() => 0),
      ]);

      let runningCampaigns = 0;
      let scheduledCampaigns = 0;
      let completedCampaigns = 0;

      try {
        const allCampaigns = await db.campaigns.toArray();
        // runningCampaigns = allCampaigns.filter(c => c.status === 'running').length;
        // scheduledCampaigns = allCampaigns.filter(c => c.status === 'scheduled').length;
        // completedCampaigns = allCampaigns.filter(c => c.status === 'completed').length;
        allCampaigns.forEach(c => {
          if (c.status === 'running') runningCampaigns++;
          if (c.status === 'scheduled') scheduledCampaigns++;
          if (c.status === 'completed') completedCampaigns++;
        });
      } catch (error) {
        debugLogger.error('Error getting campaign status counts:', error);
      }

      const activeCampaigns = runningCampaigns + scheduledCampaigns;

      return {
        contacts: contactCount,
        messages: messageCount,
        campaigns: campaignCount,
        activeCampaigns,
        completedCampaigns,
      };
    } catch (error: any) {
      debugLogger.error('Failed to get stats:', error);
      await log('error', 'Failed to get stats', { error: error instanceof Error ? error.message : 'Unknown error' });

      return {
        contacts: 0,
        messages: 0,
        campaigns: 0,
        activeCampaigns: 0,
        completedCampaigns: 0,
      };
    }
  },
});
// Export type for IDE support
export type StatsOps = ReturnType<typeof createStatsOps>;
