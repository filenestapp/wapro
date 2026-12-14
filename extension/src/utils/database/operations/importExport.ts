import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';

type Deps = { db: WAProDatabase; log: LogFn };

export const createImportExportOps = ({ db, log }: Deps) => ({
  async exportData() {
    try {
      const [allContacts, allMessages, allCampaigns, allSettings] = await Promise.all([
        db.contacts.toArray(),
        db.messages.toArray(),
        db.campaigns.toArray(),
        db.settings.toArray(),
      ]);

      const data = {
        contacts: allContacts,
        messages: allMessages.filter(message => message.isActive !== false),
        campaigns: allCampaigns,
        settings: allSettings,
        exportedAt: new Date(),
      };

      await log('info', 'Data exported successfully');
      return data;
    } catch (error: any) {
      await log('error', 'Failed to export data', { error: error instanceof Error ? error.message : 'Unknown error' });
      throw error;
    }
  },

  async importData(data: any) {
    try {
      await db.transaction('rw', db.contacts, db.messages, db.campaigns, db.settings, async () => {
        if (data.contacts) {
          const addContacts = [];
          for (const contact of data.contacts) {
            addContacts.push(contact);
          }
          await db.contacts.bulkAdd(addContacts);
        }
        if (data.messages) {
          await db.messages.bulkAdd(data.messages);
        }
        if (data.campaigns) {
          await db.campaigns.bulkAdd(data.campaigns);
        }
        if (data.settings) {
          await db.settings.bulkPut(data.settings);
        }
      });

      await log('info', 'Data imported successfully', {
        contacts: data.contacts?.length || 0,
        messages: data.messages?.length || 0,
        campaigns: data.campaigns?.length || 0,
      });

      return true;
    } catch (error: any) {
      await log('error', 'Failed to import data', { error: error instanceof Error ? error.message : 'Unknown error' });
      throw error;
    }
  },
});

// Export type for IDE support
export type ImportExportOps = ReturnType<typeof createImportExportOps>;
