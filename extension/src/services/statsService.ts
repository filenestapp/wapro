import { dbUtils, db } from '../utils/database';

export const statsService = {
  async getStats() {
    // This delegates to dbUtils for now as stats are complex aggregations
    // In the future this could be moved to use data providers with proper aggregation
    return dbUtils.getStats();
  },

  async getLogs(limit: number = 10) {
    // This delegates to dbUtils for now as logs are a separate concern
    // In the future this could be moved to use data providers
    return dbUtils.getLogs(limit);
  },

  async exportData() {
    // This delegates to dbUtils for now as export involves multiple tables
    // In the future this could be moved to use data providers
    return dbUtils.exportData();
  },

  async importData(data: any) {
    // This delegates to dbUtils for now as import involves multiple tables
    // In the future this could be moved to use data providers
    return dbUtils.importData(data);
  },

  async clearAllData() {
    // Clear all database tables - this is a destructive operation
    await Promise.all([
      db.contacts.clear(),
      db.messages.clear(),
      db.campaigns.clear(),
      db.logs.clear(),
      db.todos.clear(),
      db.knowledgeEntries.clear(),
      db.settings.clear(),
      db.timeBasedReplies.clear(),
    ]);
  },
};