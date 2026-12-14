import { authService } from '../../../services/authService';
import type { DbAIAnalysisReport } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';

type Deps = { db: WAProDatabase; log: LogFn };

export const createAIAnalysisReportOps = ({ db, log }: Deps) => ({
  async getAIAnalysisReports(limit?: number): Promise<DbAIAnalysisReport[]> {
    const reports = await db.aiAnalysisReports.orderBy('createdAt').reverse().toArray();
    return limit ? reports.slice(0, limit) : reports;
  },

  async getAIAnalysisReport(id: string): Promise<DbAIAnalysisReport | null> {
    const report = await db.aiAnalysisReports.get(id);
    return report || null;
  },

  async createAIAnalysisReport(
    payload: DbAIAnalysisReport
  ): Promise<DbAIAnalysisReport> {
    if (!payload.id) {
      payload.id = authService.generateUniqueId('report');
    }
    
    await db.aiAnalysisReports.add({
      ...payload,
      createdAt: payload.createdAt ? new Date(payload.createdAt) : new Date(),
      updatedAt: payload.updatedAt ? new Date(payload.updatedAt) : new Date(),
      version: payload.version ?? 1,
    });
    const report = await db.aiAnalysisReports.get(payload.id);
    if (!report) {
      throw new Error('Failed to create AI analysis report');
    }
    return report;
  },

  async updateAIAnalysisReport(id: string, payload: Partial<DbAIAnalysisReport>): Promise<void> {
    await db.aiAnalysisReports.update(id, payload);
  },

  async deleteAIAnalysisReport(id: string): Promise<boolean> {
    try {
      await db.aiAnalysisReports.delete(id);
      return true;
    } catch (error: any) {
      await log('error', `Failed to delete AI analysis report: ${id}`, { error: error.message });
      return false;
    }
  },

  async getAIAnalysisReportsByStatus(status: 'completed' | 'failed' | 'processing'): Promise<DbAIAnalysisReport[]> {
    return await db.aiAnalysisReports.where('status').equals(status).toArray();
  },

  async getAIAnalysisReportsByPrompt(promptId: string): Promise<DbAIAnalysisReport[]> {
    return await db.aiAnalysisReports.where('promptId').equals(promptId).toArray();
  },

  async updateAIAnalysisReportStatus(
    id: string,
    status: 'completed' | 'failed' | 'processing',
    error?: string
  ): Promise<void> {
    const updateData: Partial<DbAIAnalysisReport> = { status };
    if (error) {
      updateData.error = error;
    }
    await db.aiAnalysisReports.update(id, updateData);
  },

  async bulkUpsertAIAnalysisReports(
    reports: Array<Partial<DbAIAnalysisReport> & { id?: string }>
  ): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    if (!Array.isArray(reports) || reports.length === 0) {
      return { addedIds: [], updatedIds: [] };
    }

    const addedIds: string[] = [];
    const updatedIds: string[] = [];

    await db.transaction('rw', db.aiAnalysisReports, async () => {
      for (const report of reports) {
        let id = report.id || undefined;
        if (id) {
          const existing = await db.aiAnalysisReports.get(id);
          if (existing) {
            const localVersion = existing.version ?? 0;
            const remoteVersion = report.version ?? 0;
            if (remoteVersion > localVersion) {
              await db.aiAnalysisReports.update(id, {
                ...report,
                updatedAt: report.updatedAt ? new Date(report.updatedAt as any) : new Date(),
              });
              updatedIds.push(id);
            }
            continue;
          }
        } else {
          id = authService.generateUniqueId('report');
        }

        await db.aiAnalysisReports.add({
          ...report,
          id,
          createdAt: report.createdAt ? new Date(report.createdAt as any) : new Date(),
          updatedAt: report.updatedAt ? new Date(report.updatedAt as any) : new Date(),
          version: report.version ?? 1,
        } as DbAIAnalysisReport);
        addedIds.push(id);
      }
    });

    await log('info', 'AI Analysis Reports bulk upsert completed', { addedIds, updatedIds });
    return { addedIds, updatedIds };
  },
});

// Export type for IDE support
export type AIAnalysisReportOps = ReturnType<typeof createAIAnalysisReportOps>;
