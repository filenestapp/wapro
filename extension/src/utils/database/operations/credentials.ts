import { authService } from '../../../services/authService';
import type { DbCredential } from '../../../types/whatsapp';
import type { WAProDatabase } from '../schema';
import type { LogFn } from '../logger';

type Deps = { db: WAProDatabase; log: LogFn };

export const createCredentialOps = ({ db, log }: Deps) => ({
  async getCredentials(): Promise<DbCredential[]> {
    try {
      return await db.credentials.orderBy('name').toArray();
    } catch (error: any) {
      await log('error', 'Failed to get credentials', { error: error.message });
      return [];
    }
  },

  async getCredential(id: string): Promise<DbCredential | null> {
    try {
      const credential = await db.credentials.get(id);
      return credential || null;
    } catch (error: any) {
      await log('error', `Failed to get credential: ${id}`, { error: error.message });
      return null;
    }
  },

  async addCredential(credential: DbCredential): Promise<string> {
    try {
      const id = credential.id || authService.generateUniqueId('credential');
      const cred: DbCredential = {
        id,
        ...credential,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await db.credentials.add(cred);
      await log('info', `Credential added: ${credential.name}`);
      return id;
    } catch (error: any) {
      await log('error', 'Failed to add credential', { error: error.message });
      throw error;
    }
  },

  async updateCredential(id: string, updates: Partial<DbCredential>): Promise<boolean> {
    try {
      await db.credentials.update(id, {
        ...updates,
        updatedAt: new Date(),
      });
      await log('info', `Credential updated: ${id}`);
      return true;
    } catch (error: any) {
      await log('error', `Failed to update credential: ${id}`, { error: error.message });
      return false;
    }
  },

  async deleteCredential(id: string): Promise<boolean> {
    try {
      await db.credentials.delete(id);
      await log('info', `Credential deleted: ${id}`);
      return true;
    } catch (error: any) {
      await log('error', `Failed to delete credential: ${id}`, { error: error.message });
      return false;
    }
  },
});

// Export type for IDE support
export type CredentialOps = ReturnType<typeof createCredentialOps>;
