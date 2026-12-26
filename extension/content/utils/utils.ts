import { debugLogger } from './debug';
import { failedSend } from './sendResult';
import { NO_ANSWER } from '../../src/utils/noAnswer';
import { PostMessage } from "../../src/types/whatsapp";

// Re-export image utilities for convenience
export * from './imageUtils';

export function scrollChatToBottom(chatContainer?: HTMLElement): void {
    const cmd = window.WPP?.whatsapp?.Cmd;
    try {
        cmd.scrollChatToBottom();
    } catch (error) {
        try {
            if (!chatContainer) {
                chatContainer = document.querySelector('#main div[class*="copyable-area"] div[tabindex="0"]') as HTMLElement;
            }

            if (chatContainer) {
                chatContainer.scrollTop = chatContainer.scrollHeight;
            }
        } catch (error) {
            debugLogger.error('Error scrolling chat to bottom:', error);
        }
    }
}

export function scrollChat(currentElement?: HTMLElement, length?: number): void {
    try {
        const chatContainer = getChatContainer() as HTMLElement;

        if (chatContainer && currentElement && length) {
            // Get the current element's position relative to the chat container
            const elementRect = currentElement.getBoundingClientRect();
            const containerRect = chatContainer.getBoundingClientRect();

            // Calculate the element's distance from the bottom of the visible container
            const elementDistanceFromBottom = containerRect.bottom - elementRect.bottom;

            // If element's distance from bottom is less than length, scroll to bottom
            if (elementDistanceFromBottom < length) {
                chatContainer.scrollTop = chatContainer.scrollHeight;
            } else {
                // Otherwise scroll down by the specified length
                chatContainer.scrollTop += length;
            }
        }
    } catch (error) {
        debugLogger.error('Error scrolling chat:', error);
    }
}

export function getChatContainer(): HTMLElement | null {
    return document.querySelector('#main div[class*="copyable-area"] div[tabindex="0"]') as HTMLElement;
}

export function makeMessageRequestId(message: PostMessage): PostMessage {
    if (message.requestId === undefined) {
        message.requestId = message.type + '_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
    }
    return message;
}

export function postMessageToWindow(message: PostMessage): string | undefined {
    message = makeMessageRequestId(message);
    debugLogger.log('postMessageToWindow', message.type, message.requestId);
    window.postMessage(message, '*');
    return message.requestId;
}
export async function sendMessageByMock(waPro: any, payload: any) {
    if (!payload) return false;
    if (!payload.contactId) return false;
    if (!payload.message) return false;
    try {
        // Opening the UI is best effort. The send resolves the recipient independently.
        await waPro.openChat(payload.contactId);
    } catch (error) {
        // Only opening the chat was requested. A late response cannot start a send.
        const failure = failedSend(error);
        if ((error as { code?: string } | null)?.code === NO_ANSWER) failure.openChatUnanswered = true;
        return failure;
    }

    return await waPro.sendMessage(payload.contactId, payload.message);
}



// export function getContactIdFromUniqueId(uniqueId: string): string {
//     // If uniqueId contains '_', return the part after '_', otherwise return uniqueId
//     if(uniqueId.indexOf('_') !== -1) {
//         return uniqueId.split('_')[1];
//     }
//     return uniqueId;
// }
