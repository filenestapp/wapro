import { authService } from '../../../services/authService';
import type { DbAIPrompt } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';

type Deps = { db: WAProDatabase; log: LogFn };

export const createAIPromptOps = ({ db, log }: Deps) => ({
  async getAIPrompts(includeInactive: boolean = false): Promise<DbAIPrompt[]> {
    const prompts = await db.aiPrompts.orderBy('createdAt').toArray();
    return includeInactive ? prompts : prompts.filter(prompt => prompt.isActive);
  },

  async getAIPrompt(id: string): Promise<DbAIPrompt | null> {
    const prompt = await db.aiPrompts.get(id);
    return prompt || null;
  },

  async getAIPromptsByType(type: 'sentiment' | 'topic' | 'behavior' | 'custom'): Promise<DbAIPrompt[]> {
    return await db.aiPrompts.where('type').equals(type).toArray();
  },

  async getActiveAIPromptsByType(type: 'sentiment' | 'topic' | 'behavior' | 'custom'): Promise<DbAIPrompt[]> {
    return await db.aiPrompts.where('type').equals(type).and(prompt => prompt.isActive).toArray();
  },

  async createAIPrompt(
    payload: DbAIPrompt
  ): Promise<DbAIPrompt> {
    if (!payload.id) {
      payload.id = authService.generateUniqueId('prompt');
    }
    await db.aiPrompts.add({
      ...payload,
      createdAt: new Date(),
      updatedAt: new Date(),
      usageCount: 0,
      version: 1,
    });
    const prompt = await db.aiPrompts.get(payload.id);
    if (!prompt) {
      throw new Error('Failed to create AI prompt');
    }
    return prompt;
  },

  async updateAIPrompt(id: string, payload: Partial<DbAIPrompt>): Promise<void> {
    await db.aiPrompts.update(id, payload);
  },

  async deleteAIPrompt(id: string): Promise<boolean> {
    try {
      const prompt = await db.aiPrompts.get(id);
      if (prompt?.isBuiltIn) {
        await this.updateAIPrompt(id, { isActive: false });
      } else {
        await db.aiPrompts.delete(id);
      }
      return true;
    } catch (error: any) {
      await log('error', `Failed to delete AI prompt: ${id}`, { error: error.message });
      return false;
    }
  },

  async toggleAIPromptActive(id: string): Promise<void> {
    const prompt = await db.aiPrompts.get(id);
    if (!prompt) {
      throw new Error('AI prompt not found');
    }
    await this.updateAIPrompt(id, { isActive: !prompt.isActive });
  },

  async incrementPromptUsage(id: string): Promise<void> {
    const prompt = await db.aiPrompts.get(id);
    if (!prompt) {
      throw new Error('AI prompt not found');
    }
    await this.updateAIPrompt(id, { usageCount: (prompt.usageCount || 0) + 1 });
  },

  async getPopularPrompts(limit: number = 5): Promise<DbAIPrompt[]> {
    return await db.aiPrompts.orderBy('usageCount').reverse().limit(limit).toArray();
  },

  async searchAIPrompts(query: string): Promise<DbAIPrompt[]> {
    const lowerQuery = query.toLowerCase();
    const allPrompts = await db.aiPrompts.toArray();
    return allPrompts.filter(
      prompt =>
        prompt.name.toLowerCase().includes(lowerQuery) ||
        prompt.description?.toLowerCase().includes(lowerQuery) ||
        prompt.content.toLowerCase().includes(lowerQuery)
    );
  },

  async bulkUpsertAIPrompts(
    prompts: Array<Partial<DbAIPrompt> & { id?: string }>
  ): Promise<{ addedIds: string[]; updatedIds: string[] }> {
    if (!Array.isArray(prompts) || prompts.length === 0) {
      return { addedIds: [], updatedIds: [] };
    }

    const addedIds: string[] = [];
    const updatedIds: string[] = [];

    await db.transaction('rw', db.aiPrompts, async () => {
      for (const prompt of prompts) {
        let id = prompt.id;
        if (id) {
          const existing = await db.aiPrompts.get(id);
          if (existing) {
            const localVersion = existing.version ?? 0;
            const remoteVersion = prompt.version ?? 0;

            if (remoteVersion > localVersion) {
              await db.aiPrompts.update(id, {
                ...prompt,
                updatedAt: prompt.updatedAt ? new Date(prompt.updatedAt as any) : new Date(),
              });
              updatedIds.push(id);
            }
            continue;
          }
        } else {
          id = authService.generateUniqueId('prompt');
        }

        await db.aiPrompts.add({
          ...prompt,
          id,
          createdAt: prompt.createdAt ? new Date(prompt.createdAt as any) : new Date(),
          updatedAt: prompt.updatedAt ? new Date(prompt.updatedAt as any) : new Date(),
          usageCount: prompt.usageCount ?? 0,
          version: prompt.version ?? 1,
        } as DbAIPrompt);
        addedIds.push(id);
      }
    });

    await log('info', 'AI Prompts bulk upsert completed', { addedIds, updatedIds });
    return { addedIds, updatedIds };
  },
});

// Export type for IDE support
export type AIPromptOps = ReturnType<typeof createAIPromptOps>;
