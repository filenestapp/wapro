// Translation Service for message translation

import { AccessPromptShown, ApiProxyService } from './ApiProxyService';
import { debugLogger } from '../utils/debug';
import { TranslationCacheService } from './TranslationCacheService';
import { t } from './i18nService';
import { Singleton } from '../utils/Singleton';
import { ChatMessage } from '../../src/types/whatsapp';
import { MessageService } from './message/MessageService';

export interface TranslationResult {
    accessPromptShown?: boolean;
    success: boolean;
    originalText: string;
    translatedText?: string;
    targetLanguage: string;
    sourceLanguage?: string;
    error?: string;
    confidence?: number;
    messageId: string;
    timestamp: number;
}

export interface TranslationRequest {
    text: string;
    targetLanguage: string;
    sourceLanguage?: string;
    chatContent?: ChatMessage[];
    messageId?: string;
    chatId?: string;
}

export interface TranslationApiResponse {
    translatedText: string;
    sourceLanguage?: string;
    confidence?: number;
    error?: string;
}

// const apiProxy = ApiProxyService.getInstance();

export class TranslateService extends Singleton<TranslateService> {
    private cacheService: TranslationCacheService;
    private WAPro: any;

    constructor() {
        super();
        // Initialize cache service
        this.cacheService = TranslationCacheService.getInstance();

    }

    public setWAPro(WAPro: any): TranslateService {
        this.WAPro = WAPro;
        return this;
    }

    /**
     * Translate a message with optional chat context
     */
    public async translateMessage(
        messageId: string,
        originalText: string,
        targetLanguage: string = 'zh',
        chatId: string,
        chatContext?: any[]
    ): Promise<TranslationResult> {
        const timestamp = Date.now();

        try {
            debugLogger.log('TranslateService: Starting translation', {
                messageId,
                originalText: originalText.substring(0, 100) + '...',
                targetLanguage,
                chatId,
                hasContext: !!chatContext,
            });

            // Validate input
            if (!originalText?.trim()) {
                return {
                    success: false,
                    originalText,
                    targetLanguage,
                    error: t('translateInputEmpty'),
                    messageId,
                    timestamp,
                };
            }

            const formattedChatContext = await this.getFormattedChatContext(chatId, messageId);

            if(!messageId && formattedChatContext.length > 0) {
                messageId = formattedChatContext[formattedChatContext.length - 1].id;
            }
            
            // Check cache first
            const cachedTranslation = await this.cacheService.getCachedTranslation(
                messageId,
                targetLanguage,
                originalText.trim()
            );
            
            
            

            if (cachedTranslation) {
                debugLogger.log('TranslateService: Using cached translation', messageId);
                return {
                    success: true,
                    originalText: cachedTranslation.originalText,
                    translatedText: cachedTranslation.translatedText,
                    targetLanguage: cachedTranslation.targetLanguage,
                    sourceLanguage: cachedTranslation.sourceLanguage,
                    confidence: cachedTranslation.confidence,
                    messageId,
                    timestamp: cachedTranslation.timestamp,
                };
            }

            const translationRequest: TranslationRequest = {
                text: originalText.trim(),
                targetLanguage: targetLanguage,
                chatContent: formattedChatContext,
                messageId,
                chatId,
            };

            debugLogger.log('TranslateService: Translation request', translationRequest);

            // Call translation API
            const apiResponse = await this.callTranslationApi(translationRequest);

            if (apiResponse.success && apiResponse.data) {
                const translationData = apiResponse.data.data as TranslationApiResponse;

                const result: TranslationResult = {
                    success: true,
                    originalText,
                    translatedText: translationData.translatedText,
                    targetLanguage,
                    sourceLanguage: translationData.sourceLanguage,
                    confidence: translationData.confidence,
                    messageId,
                    timestamp,
                };

                // Cache successful translation
                try {
                    await this.cacheService.cacheTranslation(messageId, result, chatId);
                } catch (cacheError) {
                    debugLogger.warn('TranslateService: Failed to cache translation', cacheError);
                    // Don't fail the translation if caching fails
                }

                return result;
            } else {
                return {
                    success: false,
                    originalText,
                    targetLanguage,
                    error: apiResponse.error || t('unknownError'),
                    accessPromptShown: apiResponse.accessPromptShown,
                    messageId,
                    timestamp,
                };
            }
        } catch (error) {
            debugLogger.error('TranslateService: Translation failed', error);
            return {
                success: false,
                originalText,
                targetLanguage,
                error: error instanceof Error ? error.message : t('unknownError'),
                messageId,
                timestamp,
            };
        }
    }

    public async getFormattedChatContext(chatId: string, messageId: string, count: number = 10, onlyText: boolean = true): Promise<ChatMessage[]> {
        // Get chat context if not provided
        let contextMessages: ChatMessage[] = [];
        try {
            if(chatId) {
                debugLogger.log('TranslateService: Getting chat context for better translation');
                const chatMessages = await this.getChatContext(chatId, messageId, count, onlyText);
                if(chatMessages.length == 0) {
                    return [];
                }
                contextMessages = chatMessages;
            }
        } catch (error) {
            debugLogger.warn('TranslateService: Failed to get chat context, proceeding without it', error);
        }
        return contextMessages;
    }

    /**
     * Get chat context using WAInjectService
     */
    private async getChatContext(chatId: string, currentMessageId: string, count: number = 10, onlyText: boolean = true): Promise<ChatMessage[]> {
        const waPro = this.WAPro;

        if (!waPro?.getChatMessage) {
            throw new Error('getChatMessage method not available');
        }
        let options: any = {
            count: count
        };
        if (currentMessageId) {
            options['direction'] = 'before';
            options['id'] = currentMessageId;
        }
        // Get recent messages for context (last 10 messages, only text)
        const messages = await waPro.getChatMessage(chatId, options);

        if (!Array.isArray(messages)) {
            throw new Error('Invalid messages response');
        }
        // debugLogger.log("messages", messages);
        // Filter and convert to ChatMessage format (WAInjectService already returns compatible format)
        // return messages
        //     .filter(msg => this.isValidMessage(msg, currentMessageId, onlyText))// Exclude current message
        //     .slice(-count); // Last count messages
        let validMessages: ChatMessage[] = [];
        for (const msg of messages) {
            if(onlyText && msg.isMedia) {
                continue;
            }
            if(msg.id === currentMessageId) {
                continue;
            }
            if(msg.isMedia) {
                const parsedMsg = await MessageService.getInstance().setWAPro(this.WAPro).parseMessage(msg);
                validMessages.push(parsedMsg);
            } else {
                validMessages.push(msg);
            }
        }
        return validMessages;
    }

    // private isValidMessage(msg: ChatMessage, currentMessageId: string, onlyText: boolean): boolean {
    //     // Valid message criteria:
    //     // 1. Has meaningful content (body, caption, or media)
    //     // 2. Not a system message we want to ignore
    //     // 3. Not too old (optional filter)
    //     //body length < 100KB
    //     if (!msg) {
    //         return false;
    //     }

    //     if(onlyText && msg.hasMedia === true) {
    //         return false;
    //     }

    //     const hasContent = (msg.body && msg.body.trim().length > 0 && msg.body.trim().length < 100000) ||
    //         (msg.caption && msg.caption.trim().length > 0) ||
    //         (msg.hasMedia === true);

    //     // Skip certain system message types
    //     const isSystemMessage = msg.type === 'notification_template' ||
    //         msg.type === 'protocol' ||
    //         msg.subtype === 'add' ||
    //         msg.subtype === 'remove';

    //     return hasContent && !isSystemMessage && msg.id !== currentMessageId;
    // }

    // /**
    //  * Extract context strings from provided chat context
    //  */
    // private extractContextFromChatContext(raw: ChatMessage): ChatMessage {
    //     const message: ChatMessage = {
    //         id: raw.id,
    //         serialized: raw.serialized,
    //         isMedia: raw.isMedia,
    //         type: raw.type,
    //         body: raw.body,
    //         caption: raw.caption,
    //         timestamp: raw.timestamp,
    //         from: raw.from,
    //         fromName: raw.notifyName || raw.pushname || raw.author,
    //         to: raw.to,
    //         fromMe: raw.fromMe,
    //         quotedMsg: raw.quotedMsg ? this.extractContextFromChatContext(raw.quotedMsg) : undefined,
    //     };
    //     return message;
    // }

    /**
     * Call the translation API
     */
    private async callTranslationApi(request: TranslationRequest) {
        try {
            debugLogger.log('TranslateService: Calling translation API', {
                textLength: request.text.length,
                targetLanguage: request.targetLanguage,
                hasContext: !!request.chatContent?.length,
            });

            // apiProxy returns { data, pagination } format matching apiClient
            const response = await ApiProxyService.getInstance().post('/user/ai/translator', request);

            debugLogger.log('TranslateService: API response', response);

            return {
                success: true,
                data:{
                    data: response.data,
                },
            };
        } catch (error) {
            debugLogger.error('TranslateService: API call failed', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'API call failed',
                accessPromptShown: error instanceof AccessPromptShown,
            };
        }
    }

    /**
     * Batch translate multiple messages
     */
    async translateMessages(
        messages: Array<{
            messageId: string;
            text: string;
            chatId: string;
        }>,
        targetLanguage: string = 'zh'
    ): Promise<TranslationResult[]> {
        const results: TranslationResult[] = [];

        for (const message of messages) {
            try {
                const result = await this.translateMessage(
                    message.messageId,
                    message.text,
                    targetLanguage,
                    message.chatId
                );
                results.push(result);

                // Add small delay to avoid rate limiting
                await new Promise(resolve => setTimeout(resolve, 100));
            } catch (error) {
                results.push({
                    success: false,
                    originalText: message.text,
                    targetLanguage,
                    error: error instanceof Error ? error.message : 'Batch translation failed',
                    messageId: message.messageId,
                    timestamp: Date.now(),
                });
            }
        }

        return results;
    }

    /**
     * Update API configuration
     */
    updateApiConfig(config: { baseUrl?: string; timeout?: number; headers?: Record<string, string> }): void {
        ApiProxyService.getInstance().updateConfig(config);
    }
    /**
     * Generate smart replies with caching based on last message ID
     */
    async generateSmartReplies(
        chatId: string,
        outputLanguage: string = 'zh',
        count: number = 10
    ): Promise<{success: boolean; data?: any; error?: string}> {
        try {
            // Get chat context
            const chatContext = await this.getFormattedChatContext(chatId, '', count);
            
            // Check if chat context is empty
            if (!chatContext || chatContext.length === 0) {
                return {
                    success: false,
                    error: 'No chat records available'
                };
            }

            // Get last message ID for caching
            const lastMessageId = chatContext[chatContext.length - 1]?.id || '';
            const cacheKey = `${chatId}_${outputLanguage}_${lastMessageId}`;
            
            // Check persistent cache first
            const cachedResult = await this.cacheService.getCachedSmartReply(cacheKey);
            if (cachedResult && cachedResult.lastMessageId === lastMessageId) {
                debugLogger.log('TranslateService: Using cached smart reply', cacheKey);
                return {
                    success: true,
                    data: {
                        data: cachedResult.data
                    }
                };
            }

            // Call API
            debugLogger.log('TranslateService: Calling smart replies API', {
                chatId,
                outputLanguage,
                messagesCount: chatContext.length,
                lastMessageId
            });

            const response = await ApiProxyService.getInstance().post('/user/ai/generateSmartReplies', {
                messages: chatContext,
                outputLanguage: outputLanguage
            });

            // Cache successful response using persistent cache
            try {
                await this.cacheService.cacheSmartReply(
                    cacheKey,
                    chatId,
                    lastMessageId,
                    outputLanguage,
                    response.data
                );
            } catch (cacheError) {
                debugLogger.warn('TranslateService: Failed to cache smart reply', cacheError);
                // Don't fail the operation if caching fails
            }

            debugLogger.log('TranslateService: Smart replies generated and cached', cacheKey);
            return {
                success: true,
                data: {
                    data: response.data
                }
            };

        } catch (error) {
            debugLogger.error('TranslateService: Smart replies generation failed', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error occurred'
            };
        }
    }

    /**
     * Clear smart reply cache
     */
    async clearSmartReplyCache(): Promise<void> {
        await this.cacheService.clearSmartReplyCache();
    }

    /**
     * Get smart reply cache statistics
     */
    async getSmartReplyCacheStats(): Promise<{
        totalEntries: number;
        expiredEntries: number;
    }> {
        return await this.cacheService.getSmartReplyCacheStats();
    }
}