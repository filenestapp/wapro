import { Singleton } from '../../../utils/Singleton';
import { debugLogger } from '../../../utils/debug';
import { toast } from '../../../utils/toastUtils';
import { ModalUtils } from '../../../utils/modal';
import { TableEditor, TableData } from '../editors/TableEditor';
import { FieldEditor, EditableField } from '../editors/FieldEditor';
import { WAProService } from '../../WAProService';
import { iframeWorkflowService } from '../../iframeWorkflowService';
import { t } from '../../../services/i18nService';
import { TranslationCacheService } from '../../TranslationCacheService';
import { ButtonStateManager } from '../../../utils/buttonStateManager';
import { postMessageToWindow } from '../../../utils/utils';
import type { ChatMessage, WorkflowContext } from '../../../../src/types/whatsapp';

/**
 * Modal action types
 */
export type ModalActionType = 'message' | 'workflow';

/**
 * Modal display options
 */
export interface ModalDisplayOptions {
  /** Maximum width of modal content */
  maxWidth?: string;
  /** Whether to show quote checkbox */
  showQuoteCheckbox?: boolean;
  /** Whether to show workflow selector */
  showWorkflowSelector?: boolean;
  /** Default action type */
  defaultActionType?: ModalActionType;
  /** Preselected workflow ID (for linked workflows) */
  preselectedWorkflowId?: string;
  /** Whether the data is from cache */
  isCached?: boolean;
  /** Cache key for clearing cache and updating */
  cacheKey?: string;
  /** Callback to clear cache and re-execute */
  clearCacheAndReexecute?: () => Promise<void>;
  /** Original function name (for cache updates) */
  functionName?: string;
  /** Original message text (for cache updates) */
  messageText?: string;
}

/**
 * Modal result data
 */
export interface ModalResult {
  /** Action type selected by user */
  actionType: ModalActionType;
  /** Workflow ID (if workflow selected) */
  workflowId?: string;
  /** Whether to quote original message */
  quoteOriginal: boolean;
  /** Message content or workflow data */
  content: any;
}

/**
 * Function result response types
 */
export type FunctionResponseType = 'autoSend' | 'tips' | 'modal' | 'display' | 'confirm' | 'default';

/**
 * ModalManager - Manages creation and display of modal dialogs

Handles different types of modal displays for function results including
auto-send messages, toast notifications, simple modals, and complex
editable modals with tables and fields.
*/
export class ModalManager extends Singleton<ModalManager> {
  private tableEditor: TableEditor;
  private fieldEditor: FieldEditor;
  private waPro: WAProService;
  private cacheService: TranslationCacheService;

  constructor() {
    super();
    this.tableEditor = TableEditor.getInstance();
    this.fieldEditor = FieldEditor.getInstance();
    this.waPro = WAProService.getInstance();
    this.cacheService = TranslationCacheService.getInstance();
  }

  /**
   * Show function result modal based on response type
   *
   * Routes to appropriate display method based on resultData.type:
   * - autoSend: Directly sends message via WhatsApp
   * - tips: Shows toast notification
   * - modal: Shows simple modal without actions
   * - default/other: Shows editable modal with full options
   *
   * @param resultData - Response data from function execution
   * @param originalMessage - Original WhatsApp message text
   * @param messageId - Message ID for quote/reference
   * @param currentChatId - Current WhatsApp chat ID
   * @param workflowInfo - Optional workflow information (func object with action data)
   */
  async showFunctionResultModal(
    resultData: any,
    originalMessage: ChatMessage,
    messageId: string,
    currentChatId: string,
    workflowInfo?: any,
    cacheOptions?: ModalDisplayOptions
  ): Promise<any> {
    try {
      // If resultData is a string, directly show editable modal
      if (typeof resultData === 'string') {
        return await this.showEditableModal(resultData, originalMessage, messageId, currentChatId, cacheOptions, workflowInfo);
      }

      // Handle different response types based on 'type' field
      const responseType = this.detectResponseType(resultData);

      switch (responseType) {
        case 'autoSend':
          await this.handleAutoSend(resultData, currentChatId);
          break;

        case 'tips':
          this.handleTips(resultData);
          break;

        case 'modal':
          return this.handleDisplay(resultData?.data || resultData || 'No content', messageId, currentChatId);

        case 'display':
          return await this.handleDisplay(resultData, messageId, currentChatId);

        case 'confirm':
          return await this.showConfirmationModal(resultData, originalMessage, messageId, currentChatId, workflowInfo);

        default:
          // Default: show editable modal (original behavior)
          return await this.showEditableModal(resultData, originalMessage, messageId, currentChatId, cacheOptions, workflowInfo);
      }
    } catch (error) {
      debugLogger.error('[ModalManager] Error showing function result:', error);
      toast.error(t('failedToShowResult'));
      return null;
    }
  }

  private async showConfirmationModal(
    resultData: any,
    originalMessage: ChatMessage,
    messageId: string,
    currentChatId: string,
    workflowInfo?: any
  ): Promise<{ confirmed: boolean; message?: string; data?: any }> {
    return new Promise((resolve) => {
      const data = resultData?.data || resultData || {};
      const modal = ModalUtils.createModal();
      const content = ModalUtils.createModalContent('640px');
      const title = data.title || workflowInfo?.name || t('workflowConfirmation') || 'Confirm workflow step';

      const closeWithCancel = () => {
        ModalUtils.closeModal(modal);
        resolve({
          confirmed: false,
          message: 'Workflow confirmation cancelled',
          data: {
            messageId,
            currentChatId,
            originalMessage,
          },
        });
      };

      content.appendChild(ModalUtils.createModalHeader(title, closeWithCancel));

      const messageBlock = ModalUtils.createResultDisplay('');
      messageBlock.style.whiteSpace = 'pre-wrap';
      messageBlock.textContent = data.message || t('workflowConfirmMessage') || 'Do you want to continue this workflow?';
      content.appendChild(messageBlock);

      if (data.showPreviousResult !== false && data.previousNodeResult) {
        const previousTitle = document.createElement('div');
        previousTitle.textContent = t('previousNodeResult') || 'Previous node result';
        previousTitle.style.cssText = `
          margin: 12px 0 6px;
          font-weight: 600;
          color: #333;
          font-size: 13px;
        `;
        content.appendChild(previousTitle);

        const previousResult = ModalUtils.createTextArea(
          ModalUtils.formatResultData(data.previousNodeResult)
        );
        previousResult.readOnly = true;
        previousResult.style.minHeight = '120px';
        previousResult.style.maxHeight = '220px';
        content.appendChild(previousResult);
      }

      const buttonContainer = ModalUtils.createButtonContainer();
      buttonContainer.appendChild(ModalUtils.createButton(
        data.cancelText || t('cancel') || 'Cancel',
        closeWithCancel,
        { primary: false }
      ));
      buttonContainer.appendChild(ModalUtils.createButton(
        data.confirmText || t('confirm') || 'Confirm',
        () => {
          ModalUtils.closeModal(modal);
          resolve({
            confirmed: true,
            message: 'Workflow confirmation accepted',
            data: {
              messageId,
              currentChatId,
              originalMessage,
              previousNodeResult: data.previousNodeResult || null,
            },
          });
        },
        { primary: true }
      ));
      content.appendChild(buttonContainer);

      modal.appendChild(content);
      ModalUtils.showModal(modal, closeWithCancel);
      this.addModalAnimations();
    });
  }

  /**
   * Show editable modal with result data
   *
   * Creates a comprehensive modal with:
   * - Data display (textarea, table, or editable fields)
   * - Quote checkbox for original message
   * - Action type selector (message/workflow)
   * - Workflow selector (conditional)
   * - Execute button
   *
   * @param resultData - Data to display in modal
   * @param originalMessage - Original WhatsApp message text
   * @param messageId - Message ID for quote/reference
   * @param currentChatId - Current WhatsApp chat ID
   * @param options - Optional display configuration
   * @param workflowInfo - Optional workflow information for linked workflow detection
   * @returns Promise resolving to modal result
   */
  async showEditableModal(
    resultData: any,
    originalMessage: ChatMessage,
    messageId: string,
    currentChatId: string,
    options?: ModalDisplayOptions,
    workflowInfo?: any
  ): Promise<ModalResult> {
    return new Promise((resolve) => {
      const modal = ModalUtils.createModal();
      const content = ModalUtils.createModalContent(options?.maxWidth || '900px');

      // Create header
      const titleText = t('functionResult');
      const header = ModalUtils.createModalHeader(titleText, () => {
        ModalUtils.closeModal(modal);
        resolve(this.createEmptyResult());
      });
      content.appendChild(header);

      // Detect data type and create appropriate display
      const displayType = this.detectDisplayType(resultData);

      // Render content based on type
      let fields: EditableField[] | undefined;
      let tableData: TableData | null = null;

      switch (displayType) {
        case 'string':
          this.renderStringContent(content, resultData);
          break;

        case 'table':
          tableData = this.renderTableContent(content, resultData);
          if (!tableData) {
            ModalUtils.closeModal(modal);
            resolve(this.createEmptyResult());
            return;
          }
          break;

        case 'object':
          const fieldResult = this.renderFieldContent(content, resultData);
          fields = fieldResult.fields;
          break;
      }

      // Add cache indicator badge if data is from cache
      if (options?.isCached) {
        this.addCacheIndicator(content, options, modal);
      }

      // Check if workflow has linked workflow and set default action type
      let defaultActionType = options?.defaultActionType;
      let preselectedWorkflowId: string | undefined;

      debugLogger.log('[ModalManager] Checking for linked workflow...', {
        workflowInfo,
        hasAction: !!workflowInfo?.action,
        defaultActionType: options?.defaultActionType
      });

      if (workflowInfo?.action) {
        try {
          const actionData = typeof workflowInfo.action === 'string'
            ? JSON.parse(workflowInfo.action)
            : workflowInfo.action;

          debugLogger.log('[ModalManager] Parsed action data:', actionData);

          if (actionData?.nextWorkflowId) {
            debugLogger.log('[ModalManager] ✓ Workflow has linked workflow:', actionData.nextWorkflowId);
            defaultActionType = 'workflow';
            preselectedWorkflowId = actionData.nextWorkflowId;
            debugLogger.log('[ModalManager] Setting default action type to workflow with preselected ID:', preselectedWorkflowId);
          } else {
            debugLogger.log('[ModalManager] ✗ No nextWorkflowId found in action data');
          }
        } catch (err) {
          debugLogger.error('[ModalManager] Failed to parse workflow action:', err);
        }
      } else {
        debugLogger.log('[ModalManager] No workflowInfo provided');
      }

      // Create control row with actions
      const controlRowResult = this.createControlRow(
        messageId,
        currentChatId,
        async (result) => {
          ModalUtils.closeModal(modal);
          resolve(result);
        },
        {
          showQuoteCheckbox: options?.showQuoteCheckbox !== false,
          showWorkflowSelector: options?.showWorkflowSelector !== false,
          defaultActionType,
          preselectedWorkflowId
        }
      );

      content.appendChild(controlRowResult.controlRow);
      modal.appendChild(content);
      ModalUtils.showModal(modal);

      // Add CSS animations for smooth transitions
      this.addModalAnimations();

      // Load workflows if workflow selector is available (non-blocking)
      if (controlRowResult.workflowSelect && options?.showWorkflowSelector !== false) {
        debugLogger.log('[ModalManager] Loading workflows...', {
          hasWorkflowSelect: !!controlRowResult.workflowSelect,
          showWorkflowSelector: options?.showWorkflowSelector,
          preselectedWorkflowId: options?.preselectedWorkflowId
        });
        setTimeout(() => {
          this.loadWorkflows(controlRowResult.workflowSelect!).catch(error => {
            debugLogger.error('[ModalManager] Failed to load workflows:', error);
          });
        }, 0);
      } else {
        debugLogger.log('[ModalManager] Skipping workflow load:', {
          hasWorkflowSelect: !!controlRowResult.workflowSelect,
          showWorkflowSelector: options?.showWorkflowSelector
        });
      }

      // Setup execute button handler
      controlRowResult.executeButton.addEventListener('click', async () => {
        const buttonStateManager = new ButtonStateManager(controlRowResult.executeButton);

        try {
          buttonStateManager.setLoadingState();

          // Validate data based on action type
          if (controlRowResult.actionTypeSelect?.value === 'workflow' && !controlRowResult.workflowSelect?.value) {
            toast.error(t('pleaseSelectWorkflow'));
            buttonStateManager.restoreState();
            return;
          }

          if (controlRowResult.actionTypeSelect?.value === 'message' && !resultData) {
            toast.error(t('noContentToSend'));
            buttonStateManager.restoreState();
            return;
          }

          const result = await this.collectModalData({
            displayType,
            fields,
            tableData,
            resultData,
            messageId,
            checkbox: controlRowResult.checkbox,
            actionTypeSelect: controlRowResult.actionTypeSelect,
            workflowSelect: controlRowResult.workflowSelect
          });

          if (result.actionType === 'message' && result.content) {
            // Send message
            await this.sendWhatsAppMessage(currentChatId, result.content, result.quoteOriginal ? messageId : undefined);
            toast.success(t('messageSent'));
            ModalUtils.closeModal(modal);
            resolve(result);
          } else if (result.actionType === 'workflow' && result.workflowId) {
            // Execute workflow
            debugLogger.log('[ModalManager] Executing workflow:', result.workflowId, result.content);

            try {
              // Build workflow context
              const workflowContext: WorkflowContext = {
                incomingMessage: result.content || '',
                chatId: currentChatId,
                messageId,
                timestamp: Date.now(),
                originalMessage: originalMessage
              };

              // Execute workflow via iframe
              const workflowResult = await iframeWorkflowService.executeWorkflowViaIframe(
                result.workflowId,
                workflowContext
              );

              // Check execution result and route to appropriate UI
              if (workflowResult.code === 0) {
                debugLogger.log('[ModalManager] Workflow executed successfully, routing UI:', workflowResult.data);

                if (this.isUnsuccessfulWorkflowResponse(workflowResult.data)) {
                  toast.error(this.getWorkflowResponseErrorMessage(workflowResult.data));
                  ModalUtils.closeModal(modal);
                  resolve(result);
                  return;
                }

                // Update cache if cacheKey is available
                if (options?.cacheKey && options.functionName) {
                  try {
                    await this.cacheService.cacheFunctionResult(
                      options.cacheKey,
                      options.functionName,
                      messageId,
                      options.messageText || '',
                      currentChatId,
                      { data: workflowResult.data?.data || workflowResult.data }
                    );
                    debugLogger.log('[ModalManager] Function cache updated after workflow execution:', options.cacheKey);
                  } catch (cacheError) {
                    debugLogger.error('[ModalManager] Failed to update cache after workflow execution:', cacheError);
                  }
                }

                // Close current modal before showing new UI
                ModalUtils.closeModal(modal);

                // Route to appropriate UI based on response type
                // This supports autoSend, tips, modal, and default types
                await this.showFunctionResultModal(
                  workflowResult.data,              // Workflow returned data
                  originalMessage,                  // Original WhatsApp message
                  messageId,                        // Message ID
                  currentChatId,                    // Current chat ID
                  { name: result.workflowId, action: null },  // Workflow info
                  undefined                         // cacheOptions (chained execution not cached)
                );

                resolve(result);
              } else {
                toast.error(t('workflowExecutionFailed') + ': ' + (workflowResult.message || t('unknownError')));
                debugLogger.error('[ModalManager] Workflow execution failed:', workflowResult);
                ModalUtils.closeModal(modal);
                resolve(result);
              }
            } catch (workflowError) {
              debugLogger.error('[ModalManager] Workflow execution error:', workflowError);
              toast.error(t('failedToExecuteWorkflow') + ': ' + (workflowError instanceof Error ? workflowError.message : t('unknownError')));
              buttonStateManager.restoreState();
              resolve(result);
            }
          }
        } catch (error) {
          debugLogger.error('[ModalManager] Execute button error:', error);
          toast.error(t('failedToExecute') + ': ' + (error instanceof Error ? error.message : t('unknownError')));
          buttonStateManager.restoreState();
        }
      });
    });
  }

  /**
   * Show simple modal without action buttons
   *
   * @param data - Content to display (string or object)
   */
  showSimpleModal(data: any): void {
    const modal = ModalUtils.createModal();
    const content = ModalUtils.createModalContent('600px');

    // Create header
    const header = ModalUtils.createModalHeader(
      t('information'),
      () => ModalUtils.closeModal(modal)
    );
    content.appendChild(header);

    // Format and display data
    const formattedData = ModalUtils.formatResultData(data);
    const resultTextarea = ModalUtils.createTextArea(formattedData);
    resultTextarea.readOnly = true;

    const resultDiv = ModalUtils.createResultDisplay('');
    resultDiv.appendChild(resultTextarea);
    content.appendChild(resultDiv);

    modal.appendChild(content);
    ModalUtils.showModal(modal);
  }

  /**
   * Detect response type from resultData
   * Intelligently detects when data should use display UI even without explicit type field
   */
  private detectResponseType(resultData: any): FunctionResponseType {
    // First check for explicit type field at top level
    if (resultData?.type) {
      return resultData.type;
    }

    // Intelligent detection: if resultData is a simple object suitable for display UI
    // (not complex table structure, just simple key-value pairs or plain text)
    const data = resultData?.data || resultData;

    // Check if nested data has explicit type field (for cached results)
    if (data?.type) {
      return data.type;
    }

    // Check if data is plain string - suitable for display
    if (typeof data === 'string' && data.length > 0) {
      return 'display';
    }

    // Check if data is a simple object (non-array, has keys) - suitable for display
    // Exclude table-like structures with 'keys', 'names', 'items' fields
    // Note: we now check 'type' field above, so 'type' is NOT a table indicator anymore
    // if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
    //   const keys = Object.keys(data);

    //   // Exclude table structures (keys, names, items indicate table structure)
    //   const hasTableKeys = ['keys', 'names', 'items'].some(k => keys.includes(k));
    //   if (!hasTableKeys && keys.length > 0) {
    //     // This is a simple key-value object, use display UI
    //     return 'default';
    //   }
    // }

    return 'default';
  }

  /**
   * Detect display type for data
   */
  private detectDisplayType(data: any): 'string' | 'table' | 'object' {
    if (data.type && data.type == 'table') {
      return 'table';
    }

    if (data.type && data.type == 'json') {
      return 'object';
    }
    // Check if string data
    const isStringData = typeof data === 'string' ||
      (typeof data === 'object' && data !== null && !Array.isArray(data) &&
        Object.keys(data).length === 1 && 'data' in data && typeof data.data === 'string');

    if (isStringData) return 'string';

    // Check if table data - use isTableFormat method
    const isTableData = typeof data === 'object' && data !== null &&
      ('keys' in data || 'items' in data || 'names' in data);

    if (isTableData) return 'table';

    // Default to object (fields)
    return 'object';
  }

  /**
   * Handle autoSend response type
   */
  private async handleAutoSend(resultData: any, currentChatId: string): Promise<void> {
    const messageData = resultData?.data;

    if (messageData?.message) {
      if (messageData?.to) {
        if (typeof messageData.to === 'string') {
          // Send to single recipient
          await this.sendWhatsAppMessage(messageData.to, messageData.message);
        } else if (Array.isArray(messageData.to)) {
          // Send to multiple recipients
          for (const recipient of messageData.to) {
            await this.sendWhatsAppMessage(recipient, messageData.message);
          }
        }
      } else {
        // Send to current chat
        await this.sendWhatsAppMessage(currentChatId, messageData.message);
      }

      toast.success('Message sent successfully');
    }
  }

  /**
   * Handle tips response type
   */
  private handleTips(resultData: any): void {
    const tipsMessage = resultData?.data;
    if (tipsMessage) {
      toast.info(typeof tipsMessage === 'string' ? tipsMessage : JSON.stringify(tipsMessage));
    }
  }

  /**
   * Handle display response type - shows data with copy functionality
   * Supports two formats:
   * 1. Plain text - directly displayed with overall copy button
   * 2. Object - key-value list display with individual copy buttons and overall copy button
   */
  private async handleDisplay(resultData: any, messageId?: string, currentChatId?: string): Promise<void> {
    const data = resultData?.data?.data || resultData?.data;

    debugLogger.log('[ModalManager] handleDisplay data check:', {
      'resultData': resultData,
      'resultData?.data': resultData?.data,
      'resultData?.data?.data': resultData?.data?.data,
      'final data': data,
      'data type': typeof data,
      'data keys': data ? Object.keys(data) : 'N/A',
      '!data': !data
    });

    if (!data) {
      toast.error('No data to display');
      return;
    }

    const modal = ModalUtils.createModal();
    const content = ModalUtils.createModalContent('800px');

    // Create header
    const header = ModalUtils.createModalHeader(
      t('information'),
      () => ModalUtils.closeModal(modal)
    );
    content.appendChild(header);

    // Create display container
    const displayContainer = document.createElement('div');
    displayContainer.style.cssText = `
      padding: 16px;
      max-height: 600px;
      overflow-y: auto;
    `;

    // Check data type
    if (typeof data === 'string') {
      // Plain text display
      await this.renderPlainTextDisplay(displayContainer, data);
    } else if (typeof data === 'object' && data !== null) {
      // Object display
      await this.renderObjectDisplay(displayContainer, data);
    } else {
      // Fallback: convert to string
      await this.renderPlainTextDisplay(displayContainer, String(data));
    }

    content.appendChild(displayContainer);

    // Add overall copy button
    const copyAllButton = document.createElement('button');
    copyAllButton.textContent = t('copyAll') || 'Copy All';
    copyAllButton.style.cssText = `
      padding: 10px 20px;
      background: linear-gradient(135deg, #25D366 0%, #128C7E 100%);
      color: white;
      border: none;
      border-radius: 8px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      margin-top: 16px;
      display: block;
      margin-left: auto;
      margin-right: auto;
      box-shadow: 0 2px 8px rgba(37, 211, 102, 0.3);
      transition: all 0.2s ease;
    `;
    copyAllButton.onmouseover = () => {
      copyAllButton.style.transform = 'translateY(-2px)';
      copyAllButton.style.boxShadow = '0 4px 12px rgba(37, 211, 102, 0.4)';
    };
    copyAllButton.onmouseout = () => {
      copyAllButton.style.transform = '';
      copyAllButton.style.boxShadow = '0 2px 8px rgba(37, 211, 102, 0.3)';
    };

    copyAllButton.onclick = async () => {
      try {
        const textToCopy = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
        await navigator.clipboard.writeText(textToCopy);
        toast.success(t('copiedToClipboard') || 'Copied to clipboard');
        copyAllButton.textContent = '✓ ' + (t('copied') || 'Copied');
        setTimeout(() => {
          copyAllButton.textContent = t('copyAll') || 'Copy All';
        }, 2000);
      } catch (error) {
        toast.error(t('copyFailed') || 'Failed to copy');
      }
    };

    const buttonContainer = document.createElement('div');
    buttonContainer.style.cssText = `
      display: flex;
      gap: 12px;
      justify-content: center;
      margin-top: 16px;
    `;
    buttonContainer.appendChild(copyAllButton);

    // Add "Add to TODO" button
    const addToTodoButton = document.createElement('button');
    addToTodoButton.textContent = t('addToTodo') || 'Add to TODO';
    addToTodoButton.style.cssText = `
      padding: 10px 20px;
      background: linear-gradient(135deg, #FF6B6B 0%, #EE5A6F 100%);
      color: white;
      border: none;
      border-radius: 8px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(255, 107, 107, 0.3);
      transition: all 0.2s ease;
    `;
    addToTodoButton.onmouseover = () => {
      addToTodoButton.style.transform = 'translateY(-2px)';
      addToTodoButton.style.boxShadow = '0 4px 12px rgba(255, 107, 107, 0.4)';
    };
    addToTodoButton.onmouseout = () => {
      addToTodoButton.style.transform = '';
      addToTodoButton.style.boxShadow = '0 2px 8px rgba(255, 107, 107, 0.3)';
    };

    addToTodoButton.onclick = async () => {
      try {
        // Format display data as title
        let title: string;
        if (typeof data === 'string') {
          title = data;
        } else if (typeof data === 'object' && data !== null) {
          // Format object as readable key-value pairs
          title = Object.entries(data)
            .map(([key, value]) => `${key}: ${value}`)
            .join('\n');
        } else {
          title = String(data);
        }

        // Build complete payload with all required fields
        const payload: any = {
          title: title.substring(0, 500), // Limit title length
          messageText: title,
        };

        // Add messageId if available
        if (messageId) {
          payload.messageId = messageId;
        }

        // Add chatId/contactId if available
        if (currentChatId) {
          payload.contactIds = [currentChatId];
        }

        // Send OPEN_TODO_LIST_WITH_CREATE message via postMessageToWindow
        postMessageToWindow({
          type: 'OPEN_TODO_LIST_WITH_CREATE',
          payload
        });

        debugLogger.log('[ModalManager] OPEN_TODO_LIST_WITH_CREATE sent successfully:', payload);
        toast.success(t('addedToTodo') || 'Added to TODO');

        // Close the modal after successful addition
        setTimeout(() => {
          ModalUtils.closeModal(modal);
        }, 500);
      } catch (error) {
        debugLogger.error('[ModalManager] Error in add to todo:', error);
        toast.error(t('addToTodoFailed') || 'Failed to add to TODO');
      }
    };

    buttonContainer.appendChild(addToTodoButton);
    content.appendChild(buttonContainer);

    modal.appendChild(content);
    ModalUtils.showModal(modal);
  }

  /**
   * Render plain text display
   */
  private async renderPlainTextDisplay(container: HTMLElement, text: string): Promise<void> {
    const textDiv = document.createElement('div');
    textDiv.style.cssText = `
      padding: 12px;
      background: #f8f9fa;
      border: 1px solid #dee2e6;
      border-radius: 8px;
      font-family: 'Courier New', monospace;
      font-size: 13px;
      line-height: 1.6;
      white-space: pre-wrap;
      word-break: break-word;
      color: #212529;
    `;
    textDiv.textContent = text;
    container.appendChild(textDiv);
  }

  /**
   * Render object display with key-value pairs and copy functionality
   */
  private async renderObjectDisplay(container: HTMLElement, obj: any): Promise<void> {
    const listContainer = document.createElement('div');
    listContainer.style.cssText = `
      display: flex;
      flex-direction: column;
      gap: 8px;
    `;

    await this.renderObjectItems(listContainer, obj, 0);

    container.appendChild(listContainer);
  }

  /**
   * Recursively render object items
   */
  private async renderObjectItems(container: HTMLElement, obj: any, depth: number): Promise<void> {
    const maxDepth = 5; // Prevent infinite recursion
    if (depth > maxDepth) {
      const item = this.createDisplayItem('[Max depth reached]', String(JSON.stringify(obj)), true);
      container.appendChild(item);
      return;
    }

    for (const [key, value] of Object.entries(obj)) {
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        // Nested object
        const nestedContainer = document.createElement('div');
        nestedContainer.style.cssText = `
          margin-left: ${depth * 16}px;
          border-left: 2px solid #e9ecef;
          padding-left: 8px;
        `;

        const keyLabel = document.createElement('div');
        keyLabel.style.cssText = `
          font-weight: 600;
          color: #495057;
          font-size: 13px;
          margin-bottom: 4px;
        `;
        keyLabel.textContent = key + ':';
        nestedContainer.appendChild(keyLabel);

        await this.renderObjectItems(nestedContainer, value, depth + 1);
        container.appendChild(nestedContainer);
      } else {
        // Simple key-value pair
        const valueText = Array.isArray(value) ? JSON.stringify(value) : String(value);
        const item = this.createDisplayItem(key, valueText, false);
        container.appendChild(item);
      }
    }
  }

  /**
   * Create a single display item with copy button
   */
  private createDisplayItem(key: string, value: string, isDisabled: boolean): HTMLElement {
    const item = document.createElement('div');
    item.style.cssText = `
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 12px;
      background: #ffffff;
      border: 1px solid #dee2e6;
      border-radius: 6px;
      transition: background 0.2s ease;
    `;

    item.onmouseover = () => {
      item.style.background = '#f8f9fa';
    };
    item.onmouseout = () => {
      item.style.background = '#ffffff';
    };

    // Key label
    const keyLabel = document.createElement('div');
    keyLabel.style.cssText = `
      font-weight: 500;
      color: #495057;
      font-size: 13px;
      min-width: 120px;
      flex-shrink: 0;
    `;
    keyLabel.textContent = key + ':';
    item.appendChild(keyLabel);

    // Value display
    const valueDiv = document.createElement('div');
    valueDiv.style.cssText = `
      flex: 1;
      font-family: 'Courier New', monospace;
      font-size: 12px;
      color: #212529;
      word-break: break-all;
      margin-right: 8px;
      max-width: 500px;
    `;
    valueDiv.textContent = value;
    item.appendChild(valueDiv);

    // Copy button
    const copyButton = document.createElement('button');
    copyButton.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
      </svg>
    `;
    copyButton.style.cssText = `
      padding: 4px 8px;
      background: transparent;
      border: 1px solid #dee2e6;
      border-radius: 4px;
      cursor: pointer;
      color: #6c757d;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.2s ease;
    `;

    if (isDisabled) {
      copyButton.disabled = true;
      copyButton.style.opacity = '0.5';
      copyButton.style.cursor = 'not-allowed';
    } else {
      copyButton.onmouseover = () => {
        copyButton.style.background = '#25D366';
        copyButton.style.borderColor = '#25D366';
        copyButton.style.color = 'white';
      };
      copyButton.onmouseout = () => {
        copyButton.style.background = 'transparent';
        copyButton.style.borderColor = '#dee2e6';
        copyButton.style.color = '#6c757d';
      };

      copyButton.onclick = async () => {
        try {
          await navigator.clipboard.writeText(value);
          toast.success(t('copiedToClipboard') || 'Copied');
          copyButton.innerHTML = '<span style="color: #25D366;">✓</span>';
          setTimeout(() => {
            copyButton.innerHTML = `
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
              </svg>
            `;
          }, 1500);
        } catch (error) {
          toast.error(t('copyFailed') || 'Failed to copy');
        }
      };
    }

    item.appendChild(copyButton);
    return item;
  }

  /**
   * Render string content
   */
  private renderStringContent(content: HTMLElement, resultData: any): void {
    const formattedData = ModalUtils.formatResultData(resultData);
    const resultTextarea = ModalUtils.createTextArea(formattedData || t('noResultData'));
    resultTextarea.id = 'modal-textarea'; // Add ID for data collection
    const resultDiv = ModalUtils.createResultDisplay('');
    resultDiv.appendChild(resultTextarea);
    content.appendChild(resultDiv);
  }

  /**
   * Render table content
   */
  private renderTableContent(content: HTMLElement, resultData: any): TableData | null {
    const tableData = this.tableEditor.parseTableData(resultData);
    if (tableData) {
      const tableContainer = this.tableEditor.createEditableTable(tableData);
      content.appendChild(tableContainer);
      return tableData;
    } else {
      toast.error('Failed to parse table data');
      return null;
    }
  }

  /**
   * Render field content
   */
  private renderFieldContent(content: HTMLElement, resultData: any): {
    fields: EditableField[];
  } {
    const fieldData = this.fieldEditor.parseResultDataToFields(resultData);
    const editableFields = this.fieldEditor.createEditableFields(fieldData);
    content.appendChild(editableFields.fieldsContainer);
    return {
      fields: editableFields.fields
    };
  }

  /**
   * Create control row with options and execute button
   */
  private createControlRow(
    messageId: string,
    _currentChatId: string,
    _onExecute: (result: ModalResult) => void,
    options?: {
      showQuoteCheckbox?: boolean;
      showWorkflowSelector?: boolean;
      defaultActionType?: ModalActionType;
      preselectedWorkflowId?: string;
    }
  ): { controlRow: HTMLElement; executeButton: HTMLButtonElement; checkbox?: HTMLInputElement; actionTypeSelect?: HTMLSelectElement; workflowSelect?: HTMLSelectElement } {
    const controlRow = document.createElement('div');
    controlRow.style.cssText = `
      display: flex;
      align-items: center;
      gap: 16px;
      padding: 16px;
      background: linear-gradient(to bottom, #f8f9fa, #ffffff);
      border: 1px solid #dee2e6;
      border-radius: 8px;
      flex-wrap: wrap;
    `;

    let checkbox: HTMLInputElement | undefined;
    let actionTypeSelect: HTMLSelectElement | undefined;
    let workflowSelect: HTMLSelectElement | undefined;
    let workflowSelectContainer: HTMLDivElement | undefined;

    // Left: Quote checkbox (if enabled)
    if (options?.showQuoteCheckbox !== false) {
      const checkboxContainer = document.createElement('div');
      checkboxContainer.style.cssText = `
        display: flex;
        align-items: center;
        gap: 8px;
        flex: 0 0 auto;
      `;

      checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.id = 'quote-message-checkbox-' + messageId;
      checkbox.checked = true;
      checkbox.style.cssText = `
        width: 18px;
        height: 18px;
        cursor: pointer;
        accent-color: #25D366;
      `;

      const checkboxLabel = document.createElement('label');
      checkboxLabel.htmlFor = 'quote-message-checkbox-' + messageId;
      checkboxLabel.style.cssText = `
        cursor: pointer;
        color: #495057;
        font-size: 14px;
        font-weight: 500;
        white-space: nowrap;
        user-select: none;
      `;
      checkboxLabel.textContent = t('quoteOriginalMessage');

      checkboxContainer.appendChild(checkbox);
      checkboxContainer.appendChild(checkboxLabel);
      controlRow.appendChild(checkboxContainer);
    }

    // Divider line
    const divider1 = document.createElement('div');
    divider1.style.cssText = 'width: 1px; height: 24px; background: #dee2e6; flex-shrink: 0;';
    controlRow.appendChild(divider1);

    // Action type selector
    const actionTypeContainer = document.createElement('div');
    actionTypeContainer.style.cssText = `
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 0 0 auto;
    `;

    const actionLabel = document.createElement('label');
    actionLabel.style.cssText = `
      color: #495057;
      font-size: 14px;
      font-weight: 600;
      white-space: nowrap;
    `;
    actionLabel.textContent = t('actionLabel') + ':';

    actionTypeSelect = document.createElement('select');
    actionTypeSelect.id = 'modal-action-type-select';
    actionTypeSelect.style.cssText = `
      padding: 8px 12px;
      border: 1px solid #ced4da;
      border-radius: 6px;
      font-size: 14px;
      color: #212529;
      background: #ffffff;
      min-width: 160px;
      cursor: pointer;
      font-weight: 500;
      transition: border-color 0.15s ease-in-out, box-shadow 0.15s ease-in-out;
    `;
    actionTypeSelect.addEventListener('mouseenter', () => {
      actionTypeSelect.style.borderColor = '#25D366';
    });
    actionTypeSelect.addEventListener('mouseleave', () => {
      actionTypeSelect.style.borderColor = '#ced4da';
    });

    const actionTypeOptions = [
      { value: 'message', label: '📤 ' + t('sendMessage') },
      { value: 'workflow', label: '⚙️ ' + t('executeWorkflow') }
    ];

    actionTypeOptions.forEach(option => {
      const optElement = document.createElement('option');
      optElement.value = option.value;
      optElement.textContent = option.label;
      actionTypeSelect.appendChild(optElement);
    });

    actionTypeSelect.value = options?.defaultActionType || 'message';
    actionTypeContainer.appendChild(actionLabel);
    actionTypeContainer.appendChild(actionTypeSelect);
    controlRow.appendChild(actionTypeContainer);

    // Divider line
    const divider2 = document.createElement('div');
    divider2.style.cssText = 'width: 1px; height: 24px; background: #dee2e6; flex-shrink: 0;';
    controlRow.appendChild(divider2);

    // Workflow selector (hidden by default, shown when workflow selected)
    workflowSelectContainer = document.createElement('div');
    workflowSelectContainer.id = 'workflow-selector-container';
    workflowSelectContainer.style.cssText = `
      display: none;
      align-items: center;
      gap: 8px;
      flex: 0 0 auto;
      animation: fadeIn 0.3s ease-in-out;
    `;

    if (options?.showWorkflowSelector !== false) {
      const workflowLabel = document.createElement('label');
      workflowLabel.style.cssText = `
        color: #495057;
        font-size: 14px;
        font-weight: 600;
        white-space: nowrap;
      `;
      workflowLabel.textContent = t('workflowLabel') + ':';
      workflowSelectContainer.appendChild(workflowLabel);

      workflowSelect = document.createElement('select');
      workflowSelect.id = 'modal-workflow-select';
      workflowSelect.style.cssText = `
        padding: 8px 12px;
        border: 1px solid #ced4da;
        border-radius: 6px;
        font-size: 14px;
        color: #212529;
        background: #ffffff;
        min-width: 180px;
        cursor: pointer;
        font-weight: 500;
        transition: border-color 0.15s ease-in-out, box-shadow 0.15s ease-in-out;
      `;
      workflowSelect.addEventListener('mouseenter', () => {
        if (workflowSelect) {
          workflowSelect.style.borderColor = '#25D366';
        }
      });
      workflowSelect.addEventListener('mouseleave', () => {
        if (workflowSelect) {
          workflowSelect.style.borderColor = '#ced4da';
        }
      });

      // Add placeholder option
      const placeholderOption = document.createElement('option');
      placeholderOption.value = '';
      placeholderOption.textContent = t('selectWorkflowPlaceholder');
      placeholderOption.disabled = true;
      // Only set selected if there's no preselected workflow
      if (!options?.preselectedWorkflowId) {
        placeholderOption.selected = true;
      }
      workflowSelect.appendChild(placeholderOption);

      workflowSelectContainer.appendChild(workflowSelect);
      controlRow.appendChild(workflowSelectContainer);

      // Store preselected workflow ID for later use
      if (options?.preselectedWorkflowId) {
        (workflowSelect as any)._preselectedWorkflowId = options.preselectedWorkflowId;
      }
    }

    // Spacer to push button to right
    const spacer = document.createElement('div');
    spacer.style.cssText = 'flex: 1;';
    controlRow.appendChild(spacer);

    // Execute button
    const executeButton = document.createElement('button');
    executeButton.type = 'button';
    executeButton.className = 'wa-send-btn';
    executeButton.textContent = '▶ ' + t('execute');
    executeButton.style.cssText = `
      background: linear-gradient(135deg, #25D366 0%, #128c7e 100%);
      color: white;
      border: none;
      padding: 10px 24px;
      border-radius: 6px;
      cursor: pointer;
      font-weight: 600;
      font-size: 14px;
      box-shadow: 0 2px 4px rgba(37, 211, 102, 0.2);
      transition: all 0.2s ease-in-out;
      white-space: nowrap;
    `;
    executeButton.addEventListener('mouseenter', () => {
      executeButton.style.transform = 'translateY(-1px)';
      executeButton.style.boxShadow = '0 4px 8px rgba(37, 211, 102, 0.3)';
    });
    executeButton.addEventListener('mouseleave', () => {
      executeButton.style.transform = 'translateY(0)';
      executeButton.style.boxShadow = '0 2px 4px rgba(37, 211, 102, 0.2)';
    });

    controlRow.appendChild(executeButton);

    // Setup action type change handler
    actionTypeSelect.addEventListener('change', () => {
      if (workflowSelectContainer) {
        const isWorkflow = actionTypeSelect.value === 'workflow';
        workflowSelectContainer.style.display = isWorkflow ? 'flex' : 'none';

        // Visual feedback for action type
        if (isWorkflow) {
          actionTypeSelect.style.borderColor = '#6f42c1';
        } else {
          actionTypeSelect.style.borderColor = '#ced4da';
        }
      }
    });

    // Initialize workflow selector visibility based on default action type
    if (workflowSelectContainer && options?.defaultActionType === 'workflow') {
      workflowSelectContainer.style.display = 'flex';
      actionTypeSelect.style.borderColor = '#6f42c1';
      debugLogger.log('[ModalManager] Workflow selector visible by default (defaultActionType=workflow)');
    }

    return { controlRow, executeButton, checkbox, actionTypeSelect, workflowSelect };
  }

  /**
   * Load available workflows from iframe API
   */
  private async loadWorkflows(workflowSelect: HTMLSelectElement): Promise<void> {
    try {
      debugLogger.log('[ModalManager] Loading workflows...', {
        workflowSelectId: workflowSelect.id,
        currentOptions: workflowSelect.options.length
      });

      // Import ApiProxyService dynamically
      const { ApiProxyService } = await import('../../ApiProxyService');
      const apiProxy = ApiProxyService.getInstance();

      // Get all actions from iframe
      const response = await apiProxy.sendToIframe({
        type: 'LIST_ACTIONS_REQUEST',
        response: 'LIST_ACTIONS_RESPONSE',
        payload: {
          'all': 'all'
        }
      });

      debugLogger.log('[ModalManager] API response:', {
        success: response.payload?.success,
        hasData: !!response.payload?.data,
        dataLength: response.payload?.data?.length
      });

      if (!response.payload?.success || !response.payload?.data) {
        throw new Error('Failed to load actions');
      }

      // Get all workflows (not just frontend)
      const allActions = response.payload.data;
      debugLogger.log('[ModalManager] Loaded workflows:', allActions.length);

      // Clear existing options except placeholder
      while (workflowSelect.children.length > 1) {
        workflowSelect.removeChild(workflowSelect.lastChild!);
      }

      // Add workflow options (filter out default actions)
      allActions
        .filter((wf: any) => !wf.isDefault)
        .forEach((wf: any) => {
          const option = document.createElement('option');
          option.value = wf.id;
          option.textContent = `🔹 ${wf.name}`;
          workflowSelect.appendChild(option);
        });

      // Set preselected workflow if exists
      const preselectedWorkflowId = (workflowSelect as any)._preselectedWorkflowId;
      if (preselectedWorkflowId) {
        debugLogger.log('[ModalManager] Setting preselected workflow:', preselectedWorkflowId);

        // Check if the preselected workflow exists in the options
        const optionExists = Array.from(workflowSelect.options).some(
          option => option.value === preselectedWorkflowId
        );

        if (optionExists) {
          workflowSelect.value = preselectedWorkflowId;
          debugLogger.log('[ModalManager] ✓ Preselected workflow set successfully:', preselectedWorkflowId);

          // Add visual highlight to show it's preselected
          workflowSelect.style.borderColor = '#25D366';
          workflowSelect.style.backgroundColor = '#f0fff4';
          workflowSelect.style.fontWeight = '600';
        } else {
          debugLogger.warn('[ModalManager] ✗ Preselected workflow not found in options:', preselectedWorkflowId);
        }

        // Clean up
        delete (workflowSelect as any)._preselectedWorkflowId;
      } else {
        debugLogger.log('[ModalManager] No preselected workflow');
      }
    } catch (error) {
      debugLogger.error('[ModalManager] Failed to load workflows:', error);
      // Add fallback option
      const option = document.createElement('option');
      option.value = '';
      option.textContent = '⚠️ ' + t('noWorkflowsAvailable');
      option.disabled = true;
      workflowSelect.appendChild(option);
    }
  }

  /**
   * Collect data from modal based on display type
   */
  private async collectModalData(context: {
    displayType: 'string' | 'table' | 'object';
    fields?: EditableField[];
    tableData?: TableData | null;
    resultData: any;
    messageId: string;
    checkbox?: HTMLInputElement;
    actionTypeSelect?: HTMLSelectElement;
    workflowSelect?: HTMLSelectElement;
  }): Promise<ModalResult> {
    const actionType = (context.actionTypeSelect?.value as ModalActionType) || 'message';
    const quoteOriginal = context.checkbox?.checked || false;
    let content = '';

    // Collect content based on display type and action type
    switch (context.displayType) {
      case 'string':
        // Find textarea in the modal and get its value
        const textarea = document.querySelector('#modal-textarea');
        if (textarea) {
          const textValue = (textarea as HTMLTextAreaElement).value;
          // For workflow, wrap text in JSON structure
          if (actionType === 'workflow') {
            content = JSON.stringify({ text: textValue });
          } else {
            content = textValue;
          }
        }
        break;

      case 'table':
        if (context.tableData) {
          if (actionType === 'workflow') {
            // For workflow, use JSON format
            content = this.tableEditor.collectTableAsJSON(context.tableData);
          } else {
            // For message, use text format
            content = this.tableEditor.formatTableAsText(context.tableData);
          }
        }
        break;

      case 'object':
        if (context.fields) {
          if (actionType === 'message') {
            content = this.fieldEditor.formatFieldsAsText(context.fields);
          } else {
            content = this.fieldEditor.collectFieldsAsJSON(context.fields, context.fields);
          }
        }
        break;
    }

    // Get workflow ID if applicable
    let workflowId: string | undefined;
    if (actionType === 'workflow' && context.workflowSelect) {
      workflowId = context.workflowSelect.value;
    }

    return {
      actionType,
      workflowId,
      quoteOriginal,
      content
    };
  }

  /**
   * Send WhatsApp message
   */
  private async sendWhatsAppMessage(chatId: string, message: string, quotedMessage?: string): Promise<void> {
    try {
      if (quotedMessage) {
        await this.waPro.sendMessage(chatId, message, {
          quotedMsg: quotedMessage
        });
      } else {
        await this.waPro.sendMessage(chatId, message);
      }

      debugLogger.log('[ModalManager] WhatsApp message sent:', { chatId, message, quotedMessage });
    } catch (error) {
      debugLogger.error('[ModalManager] Failed to send WhatsApp message:', error);
      throw error;
    }
  }

  /**
   * Add CSS animations for modal
   */
  private addModalAnimations(): void {
    // Check if animations already added
    if (document.getElementById('modal-animations')) {
      return;
    }

    const style = document.createElement('style');
    style.id = 'modal-animations';
    style.textContent = `
      @keyframes fadeIn {
        from {
          opacity: 0;
          transform: translateY(-10px);
        }
        to {
          opacity: 1;
          transform: translateY(0);
        }
      }

      @keyframes slideIn {
        from {
          opacity: 0;
          transform: translateX(-20px);
        }
        to {
          opacity: 1;
          transform: translateX(0);
        }
      }

      @keyframes spin {
        from {
          transform: rotate(0deg);
        }
        to {
          transform: rotate(360deg);
        }
      }

      .modal-control-row {
        animation: fadeIn 0.3s ease-in-out;
      }

      .workflow-selector-show {
        animation: slideIn 0.3s ease-in-out;
      }

      .loading-spinner {
        display: inline-block;
        width: 14px;
        height: 14px;
        border: 2px solid #ffffff;
        border-top-color: transparent;
        border-radius: 50%;
        animation: spin 0.8s linear infinite;
      }
    `;
    document.head.appendChild(style);
  }

  private isUnsuccessfulWorkflowResponse(workflowData: any): boolean {
    const payload = workflowData?.data || workflowData;
    return !!(payload && typeof payload === 'object' && payload.success === false);
  }

  private getWorkflowResponseErrorMessage(workflowData: any): string {
    const payload = workflowData?.data || workflowData;
    return payload?.error || payload?.raw?.error || payload?.message || workflowData?.message || t('unknownError');
  }

  /**
   * Create empty result for modal cancellation
   */
  private createEmptyResult(): ModalResult {
    return {
      actionType: 'message',
      quoteOriginal: false,
      content: ''
    };
  }

  /**
   * Add cache indicator badge to the modal
   */
  private addCacheIndicator(content: HTMLElement, options: ModalDisplayOptions, modal: HTMLElement): void {
    if (!options.cacheKey || !options.clearCacheAndReexecute) {
      return;
    }

    // Create cache indicator container
    const cacheIndicator = document.createElement('div');
    cacheIndicator.style.cssText = `
      position: absolute;
      top: 16px;
      left: 70px;
      z-index: 5;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      background: linear-gradient(135deg, #ffc107 0%, #ff9800 100%);
      color: #fff;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 2px 4px rgba(255, 193, 7, 0.2);
      transition: all 0.2s ease-in-out;
      user-select: none;
    `;

    // Add icon and text with internationalization
    cacheIndicator.innerHTML = `
      <span style="font-size: 14px;">💾</span>
      <span>${t('cache')}</span>
      <span style="font-size: 10px; opacity: 0.9;">(${t('clickToRefresh')})</span>
    `;

    // Hover effects
    cacheIndicator.addEventListener('mouseenter', () => {
      cacheIndicator.style.transform = 'translateY(-1px)';
      cacheIndicator.style.boxShadow = '0 4px 8px rgba(255, 193, 7, 0.3)';
    });

    cacheIndicator.addEventListener('mouseleave', () => {
      cacheIndicator.style.transform = 'translateY(0)';
      cacheIndicator.style.boxShadow = '0 2px 4px rgba(255, 193, 7, 0.2)';
    });

    // Click handler - clear cache and re-execute
    cacheIndicator.addEventListener('click', async () => {
      try {
        // Show loading state
        cacheIndicator.innerHTML = `<span style="font-size: 14px;">🔄</span><span>${t('refreshing')}</span>`;
        cacheIndicator.style.cursor = 'wait';
        cacheIndicator.style.pointerEvents = 'none';

        // Clear cache and re-execute
        if (options.clearCacheAndReexecute) {
          await options.clearCacheAndReexecute();
        }

        // Close modal after successful refresh
        ModalUtils.closeModal(modal);
      } catch (error) {
        debugLogger.error('[ModalManager] Failed to clear cache and re-execute:', error);

        // Show error and restore indicator
        cacheIndicator.innerHTML = `
          <span style="font-size: 14px;">❌</span>
          <span>${t('failed')}</span>
        `;

        setTimeout(() => {
          cacheIndicator.innerHTML = `
            <span style="font-size: 14px;">💾</span>
            <span>${t('cache')}</span>
            <span style="font-size: 10px; opacity: 0.9;">(${t('clickToRefresh')})</span>
          `;
          cacheIndicator.style.cursor = 'pointer';
          cacheIndicator.style.pointerEvents = 'auto';
        }, 2000);
      }
    });

    // Add to content (after header, before table)
    content.appendChild(cacheIndicator);
  }
}
