import { useState, useEffect } from 'react';
import { debugLogger } from '../utils/debug';
import { contactService } from '../services/contactService';
import { GetDisplayNameFromContact } from '../utils/functions';

/**
 * Contact Cache Hook
 * Provides caching and batch fetching for contact names
 */
export const useContactCache = () => {
  const [contactCache, setContactCache] = useState(new Map());

  // Get contact name with caching
  const getContactName = async (chatId) => {
    if (!chatId) return null;

    // Check cache first
    if (contactCache.has(chatId)) {
      return contactCache.get(chatId);
    }

    try {
      const contact = await contactService.get(chatId);
      const name = contact ? GetDisplayNameFromContact(contact.contactInfo) : '';
      const displayName = name || chatId.split('@')[0];

      // Cache the result
      setContactCache(prev => new Map(prev).set(chatId, displayName));

      return displayName;
    } catch (error) {
      debugLogger.warn('Failed to load contact name for chat', chatId, error);
      const fallbackName = chatId.split('@')[0];

      // Cache the fallback result too
      setContactCache(prev => new Map(prev).set(chatId, fallbackName));

      return fallbackName;
    }
  };

  // Batch fetch contact names for multiple chatIds
  const batchGetContactNames = async (chatIds) => {
    if (!chatIds || chatIds.length === 0) return new Map();

    const uniqueChatIds = [...new Set(chatIds)].filter(Boolean);
    const results = new Map();
    const uncachedIds = [];

    // Check cache for each ID
    uniqueChatIds.forEach(chatId => {
      if (contactCache.has(chatId)) {
        results.set(chatId, contactCache.get(chatId));
      } else {
        uncachedIds.push(chatId);
      }
    });

    // Batch fetch uncached contacts
    if (uncachedIds.length > 0) {
      try {
        const contactPromises = uncachedIds.map(async (chatId) => {
          try {
            const contact = await contactService.get(chatId);
            const name = contact ? GetDisplayNameFromContact(contact.contactInfo) : '';
            const displayName = name || chatId.split('@')[0];
            return { chatId, displayName };
          } catch (error) {
            debugLogger.warn('Failed to load contact name for chat', chatId, error);
            const fallbackName = chatId.split('@')[0];
            return { chatId, displayName: fallbackName };
          }
        });

        const contactResults = await Promise.all(contactPromises);

        // Update cache with new results
        setContactCache(prev => {
          const newCache = new Map(prev);
          contactResults.forEach(({ chatId, displayName }) => {
            newCache.set(chatId, displayName);
            results.set(chatId, displayName);
          });
          return newCache;
        });
      } catch (error) {
        debugLogger.error('Failed to batch fetch contact names:', error);
        // Set fallback names for any that failed
        uncachedIds.forEach(chatId => {
          const fallbackName = chatId.split('@')[0];
          setContactCache(prev => new Map(prev).set(chatId, fallbackName));
          results.set(chatId, fallbackName);
        });
      }
    }

    return results;
  };

  // Clear cache
  const clearCache = () => {
    setContactCache(new Map());
  };

  return {
    getContactName,
    batchGetContactNames,
    clearCache,
    contactCache
  };
};