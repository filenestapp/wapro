import { TranslateService } from '../services/TranslateService';
import { debugLogger } from '../utils/debug';
import { toast } from '../utils/toastUtils';
import { showLoadingOnButton, clearLoadingFromButton } from '../utils/buttonLoading';
import { ModalUtils } from '../utils/modal';
import { findConversationComposeInput } from '../services/ui/translateButtonPlacement';

let isTranslating = false;

function findTranslateInputBox(): HTMLElement | null {
    return findConversationComposeInput(document)
        || document.querySelector('[contenteditable="true"][data-tab="10"]') as HTMLElement | null;
}

function showManualTranslateInputModal(): Promise<string | null> {
    return new Promise((resolve) => {
        const modal = ModalUtils.createModal();
        const content = ModalUtils.createModalContent('560px');
        let settled = false;

        const close = (value: string | null) => {
            if (settled) return;
            settled = true;
            ModalUtils.closeModal(modal);
            resolve(value);
        };

        const header = ModalUtils.createModalHeader('Translate text', () => close(null));
        const description = document.createElement('p');
        description.textContent = 'WhatsApp input box was not found. Enter text to translate below.';
        description.style.cssText = 'margin: 0 0 12px; color: #64748b; font-size: 13px;';

        const textarea = ModalUtils.createTextArea('', 'Enter text to translate...');
        textarea.style.marginBottom = '14px';

        const actions = ModalUtils.createButtonContainer();
        const cancelButton = ModalUtils.createButton('Cancel', () => close(null), { primary: false });
        const translateButton = ModalUtils.createButton('Translate', () => close(textarea.value.trim()), { primary: true });
        actions.appendChild(cancelButton);
        actions.appendChild(translateButton);

        content.appendChild(header);
        content.appendChild(description);
        content.appendChild(textarea);
        content.appendChild(actions);
        modal.appendChild(content);

        ModalUtils.showModal(modal, () => close(null));
        setTimeout(() => textarea.focus(), 0);
    });
}

export async function handleTranslate(waPro: any, translateBtn: HTMLElement, chatId: string, targetLanguage?: string): Promise<void> {
    try {
        // Prevent multiple simultaneous translations
        if (isTranslating) {
            toast.warning('Translation in progress...');
            return;
        }

        const inputBox = findTranslateInputBox();

        let textToTranslate = inputBox?.innerText?.trim() || '';
        if (!inputBox) {
            const manualText = await showManualTranslateInputModal();
            if (manualText === null) {
                return;
            }
            textToTranslate = manualText.trim();
        }

        if (!textToTranslate) {
            toast.warning('Input is empty');
            return;
        }

        // Validate text length
        if (textToTranslate.length > 10000) {
            toast.warning('Text too long (max 10,000 characters)');
            return;
        }

        // Show loading state on translate button (swap only icon if not already applied)
        isTranslating = true;
        showLoadingOnButton(translateBtn);

        // Setup TranslateService with WAPro integration
        const translateService = TranslateService.getInstance();
        translateService.setWAPro(waPro);
        
        debugLogger.log('HandleTranslate: Calling translateMessage', {
            textLength: textToTranslate.length,
            targetLanguage,
            chatId
        });

        const result = await translateService.translateMessage(
            '',
            textToTranslate,
            targetLanguage,
            chatId || ''
        );

        debugLogger.log('HandleTranslate: Translation result', {
            success: result.success,
            hasTranslatedText: !!result.translatedText,
            error: result.error
        });

        // Clear loading state from button
        clearLoadingFromButton(translateBtn);
        isTranslating = false;

        if (result.success && result.translatedText) {
            // Replace input text with translation
            waPro.setInputText(result.translatedText, chatId);
            
            // Show success with language info
            const languageInfo = result.sourceLanguage 
                ? `${result.sourceLanguage} → ${result.targetLanguage}`
                : result.targetLanguage;
            
            toast.success(`Translated to ${languageInfo}`);
            
            // Log successful translation
            debugLogger.log('HandleTranslate: Translation completed successfully', {
                originalLength: textToTranslate.length,
                translatedLength: result.translatedText.length,
                languages: languageInfo
            });
        } else if (!result.accessPromptShown) {
            const errorMessage = result.error || 'Translation failed';
            toast.error(`Translation failed: ${errorMessage}`);
            debugLogger.error('HandleTranslate: Translation failed', result);
        }

    } catch (error) {
        debugLogger.error('HandleTranslate: Unexpected error:', error);
        isTranslating = false;
        
        // Clear any loading state from button
        clearLoadingFromButton(translateBtn);
        
        // Provide specific error messages
        let errorMessage = 'Translation service unavailable';
        if (error instanceof Error) {
            if (error.message.includes('network') || error.message.includes('fetch')) {
                errorMessage = 'Network error - check connection';
            } else if (error.message.includes('timeout')) {
                errorMessage = 'Translation timeout - try again';
            } else {
                errorMessage = `Error: ${error.message}`;
            }
        }
        
        toast.error(errorMessage);
    }
}

// Helper function to replace input text

