import { dbUtils } from '../utils/database';
import { debugLogger } from '../utils/debug';
import type { DbCredential, CredentialType } from '../types/whatsapp';

/**
 * Credential authentication result with headers or query params
 */
interface CredentialAuth {
  type: CredentialType;
  value: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
}

/**
 * Credential Service - Manages authentication credentials for workflows
 */
class CredentialService {
  /**
   * Get all credentials
   */
  async getAllCredentials(): Promise<DbCredential[]> {
    try {
      return await dbUtils.getCredentials();
    } catch (error) {
      debugLogger.error('Failed to get credentials:', error);
      throw error;
    }
  }

  /**
   * Get credential by ID
   */
  async getCredential(id: string): Promise<DbCredential | null> {
    try {
      return await dbUtils.getCredential(id);
    } catch (error) {
      debugLogger.error('Failed to get credential:', error);
      throw error;
    }
  }

  /**
   * Add new credential
   */
  async addCredential(credentialData: Omit<DbCredential, 'id' | 'createdAt' | 'updatedAt' | 'version'>): Promise<DbCredential> {
    try {
      // Validate required fields
      if (!credentialData.name || !credentialData.type) {
        throw new Error('Name and type are required');
      }

      // Validate type-specific fields
      if (credentialData.type === 'basic') {
        if (!credentialData.username || !credentialData.password) {
          throw new Error('Username and password are required for Basic Auth');
        }
      } else if (credentialData.type === 'bearer') {
        if (!credentialData.token) {
          throw new Error('Token is required for Bearer Token');
        }
      } else if (credentialData.type === 'apiKey') {
        if (!credentialData.apiKeyName || !credentialData.apiKeyValue || !credentialData.apiKeyLocation) {
          throw new Error('API key name, value, and location are required for API Key');
        }
      }

      const id = await dbUtils.addCredential(credentialData);
      const credential = await dbUtils.getCredential(id);
      if (!credential) {
        throw new Error('Failed to retrieve created credential');
      }
      return credential;
    } catch (error) {
      debugLogger.error('Failed to add credential:', error);
      throw error;
    }
  }

  /**
   * Update credential
   */
  async updateCredential(id: string, updates: Partial<Omit<DbCredential, 'id' | 'createdAt' | 'updatedAt' | 'version'>>): Promise<boolean> {
    try {
      // Validate type-specific fields if type is being updated
      if (updates.type || updates.username || updates.password || updates.token ||
          updates.apiKeyName || updates.apiKeyValue || updates.apiKeyLocation) {
        const existing = await dbUtils.getCredential(id);
        if (!existing) {
          throw new Error('Credential not found');
        }

        const type = updates.type || existing.type;

        if (type === 'basic') {
          const username = updates.username !== undefined ? updates.username : existing.username;
          const password = updates.password !== undefined ? updates.password : existing.password;
          if (!username || !password) {
            throw new Error('Username and password are required for Basic Auth');
          }
        } else if (type === 'bearer') {
          const token = updates.token !== undefined ? updates.token : existing.token;
          if (!token) {
            throw new Error('Token is required for Bearer Token');
          }
        } else if (type === 'apiKey') {
          const apiKeyName = updates.apiKeyName !== undefined ? updates.apiKeyName : existing.apiKeyName;
          const apiKeyValue = updates.apiKeyValue !== undefined ? updates.apiKeyValue : existing.apiKeyValue;
          const apiKeyLocation = updates.apiKeyLocation !== undefined ? updates.apiKeyLocation : existing.apiKeyLocation;
          if (!apiKeyName || !apiKeyValue || !apiKeyLocation) {
            throw new Error('API key name, value, and location are required for API Key');
          }
        }
      }

      return await dbUtils.updateCredential(id, updates);
    } catch (error) {
      debugLogger.error('Failed to update credential:', error);
      throw error;
    }
  }

  /**
   * Delete credential
   */
  async deleteCredential(id: string): Promise<boolean> {
    try {
      return await dbUtils.deleteCredential(id);
    } catch (error) {
      debugLogger.error('Failed to delete credential:', error);
      throw error;
    }
  }

  /**
   * Get credential value for authentication
   * Returns the authentication string/header based on credential type
   */
  async getCredentialAuth(id: string): Promise<CredentialAuth> {
    try {
      const credential = await dbUtils.getCredential(id);
      if (!credential) {
        throw new Error('Credential not found');
      }

      if (credential.type === 'basic') {
        const auth = btoa(`${credential.username}:${credential.password}`);
        return {
          type: 'basic',
          value: `Basic ${auth}`,
          headers: { 'Authorization': `Basic ${auth}` }
        };
      } else if (credential.type === 'bearer') {
        return {
          type: 'bearer',
          value: `Bearer ${credential.token}`,
          headers: { 'Authorization': `Bearer ${credential.token}` }
        };
      } else if (credential.type === 'apiKey') {
        if (credential.apiKeyLocation === 'header') {
          return {
            type: 'apiKey',
            value: credential.apiKeyValue!,
            headers: { [credential.apiKeyName!]: credential.apiKeyValue! }
          };
        } else {
          // Query parameter
          return {
            type: 'apiKey',
            value: credential.apiKeyValue!,
            query: { [credential.apiKeyName!]: credential.apiKeyValue! }
          };
        }
      }

      throw new Error('Unknown credential type');
    } catch (error) {
      debugLogger.error('Failed to get credential auth:', error);
      throw error;
    }
  }
}

// Export singleton instance
export const credentialService = new CredentialService();

// Export class for testing or custom instances
export default CredentialService;
