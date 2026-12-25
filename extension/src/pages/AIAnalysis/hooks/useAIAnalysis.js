import { useEffect, useMemo, useRef, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { contactService } from '../../../services/contactService';
import { aiChatService } from '../../../services/aiChatService';
import { hybridDataProvider } from '../../../services/dataProviders/hybridProvider';
import { EMAIL_VERIFICATION_REQUIRED, isPaywallErrorCode } from '../../../services/apiClient';
import DEFAULT_PROMPTS from '../utils/defaultPrompts';
import { errorText } from '../../../utils/failureText';

const INITIAL_PROMPT_FORM = {
  name: '',
  content: '',
  type: 'custom',
  description: ''
};

const INITIAL_DELETE_PROMPT = { isOpen: false, promptId: null, promptName: '' };
const INITIAL_DELETE_HISTORY = { isOpen: false, historyId: null, historyTitle: '' };

export const useAIAnalysis = (t) => {
  const [activeTab, setActiveTab] = useState('analysis');
  const [contacts, setContacts] = useState([]);
  const [selectedContactIds, setSelectedContactIds] = useState([]);
  const [messageCount, setMessageCount] = useState(50);
  const [selectedPrompt, setSelectedPrompt] = useState('');
  const [prompts, setPrompts] = useState([]);
  const [analysisResults, setAnalysisResults] = useState([]);
  const [analysisHistory, setAnalysisHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [currentAnalysis, setCurrentAnalysis] = useState(null);
  const [streamingContent, setStreamingContent] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const streamingContainerRef = useRef(null);
  const streamUpdateRef = useRef(null);
  const [toast, setToast] = useState({
    isOpen: false,
    type: 'info',
    title: '',
    message: ''
  });
  const [typewriterContent, setTypewriterContent] = useState('');
  const [editingPrompt, setEditingPrompt] = useState(null);
  const [promptForm, setPromptForm] = useState(INITIAL_PROMPT_FORM);
  const [deletePromptState, setDeletePromptState] = useState(INITIAL_DELETE_PROMPT);
  const [deleteHistoryState, setDeleteHistoryState] = useState(INITIAL_DELETE_HISTORY);
  const [historyDetailModal, setHistoryDetailModal] = useState({ isOpen: false, item: null });

  const showToast = (type, title, message, duration = 5000) => {
    setToast({ isOpen: true, type, title, message });
    if (duration > 0) {
      setTimeout(() => {
        setToast(prev => ({ ...prev, isOpen: false }));
      }, duration);
    }
  };

  const closeToast = () => setToast(prev => ({ ...prev, isOpen: false }));

  useEffect(() => {
    if (!streamingContent || streamingContent.length === 0) {
      setTypewriterContent('');
      return;
    }

    const targetText = streamingContent;
    const currentLength = typewriterContent.length;

    if (targetText.length > currentLength) {
      const timeout = setTimeout(() => {
        const remaining = targetText.length - currentLength;
        let charsToAdd;

        if (remaining > 500) {
          charsToAdd = Math.min(Math.floor(Math.random() * 11) + 20, remaining);
        } else if (remaining > 200) {
          charsToAdd = Math.min(Math.floor(Math.random() * 6) + 10, remaining);
        } else if (remaining > 50) {
          charsToAdd = Math.min(Math.floor(Math.random() * 4) + 5, remaining);
        } else {
          charsToAdd = Math.min(Math.floor(Math.random() * 3) + 2, remaining);
        }

        const newContent = targetText.substring(0, currentLength + charsToAdd);
        setTypewriterContent(newContent);
      }, 10);

      return () => clearTimeout(timeout);
    }
  }, [streamingContent, typewriterContent]);

  useEffect(() => () => {
    if (streamUpdateRef.current) {
      clearTimeout(streamUpdateRef.current);
    }
  }, []);

  useEffect(() => {
    if (!streamingContainerRef.current || !typewriterContent) return;

    const raf = requestAnimationFrame(() => {
      const container = streamingContainerRef.current;
      if (!container) return;
      container.scrollTop = container.scrollHeight;
    });

    return () => cancelAnimationFrame(raf);
  }, [typewriterContent]);

  useEffect(() => {
    const initializeData = async () => {
      // Check for pre-selected contact from sessionStorage (from AI Analysis button)
      const preSelectedContactId = sessionStorage.getItem('aiAnalysisSelectedContact');

      if (preSelectedContactId) {
        debugLogger.log('[AI Analysis] Found pre-selected contact:', preSelectedContactId);

        // Clear the storage to avoid persistence
        sessionStorage.removeItem('aiAnalysisSelectedContact');

        // Load contacts first, then set the selected contact
        await loadContacts();
        setSelectedContactIds([preSelectedContactId]);
        debugLogger.log('[AI Analysis] Auto-selected contact:', preSelectedContactId);
      } else {
        // No pre-selected contact, just load normally
        await loadContacts();
      }

      // Load other data
      await loadPrompts();
      await loadAnalysisHistory();
    };

    initializeData().catch((error) => {
      debugLogger.error('[AI Analysis] Failed to initialize:', error);
    });

    // Listen for openAIAnalysis events (for when already on AI Analysis page)
    const handleOpenAIAnalysis = async (event) => {
      const { contactId } = event.detail || {};
      if (contactId) {
        debugLogger.log('[AI Analysis] Received openAIAnalysis event:', contactId);

        // Clear any existing sessionStorage value
        sessionStorage.removeItem('aiAnalysisSelectedContact');

        // Update selected contacts
        setSelectedContactIds([contactId]);
        debugLogger.log('[AI Analysis] Updated selected contact via event:', contactId);
      }
    };

    // Listen for navigateToAIAnalysis events (navigation)
    const handleNavigateToAIAnalysis = async (event) => {
      const { contactId } = event.detail || {};
      if (contactId) {
        debugLogger.log('[AI Analysis] Received navigateToAIAnalysis event:', contactId);

        // Clear any existing sessionStorage value
        sessionStorage.removeItem('aiAnalysisSelectedContact');

        // Update selected contacts
        setSelectedContactIds([contactId]);
        debugLogger.log('[AI Analysis] Updated selected contact via navigation:', contactId);
      }
    };

    window.addEventListener('openAIAnalysis', handleOpenAIAnalysis);
    window.addEventListener('navigateToAIAnalysis', handleNavigateToAIAnalysis);

    // Cleanup listeners on unmount
    return () => {
      window.removeEventListener('openAIAnalysis', handleOpenAIAnalysis);
      window.removeEventListener('navigateToAIAnalysis', handleNavigateToAIAnalysis);
    };
  }, []);

  const loadContacts = async () => {
    try {
      const allContacts = await contactService.list();
      debugLogger.log('Loaded contacts:', allContacts?.length || 0);
      setContacts(allContacts || []);
    } catch (error) {
      debugLogger.error('Failed to load contacts:', error);
      setContacts([]);
    }
  };

  const loadPrompts = async () => {
    try {
      const dbPrompts = await hybridDataProvider.aiPrompts.list();

      if (dbPrompts.length === 0) {
        for (const prompt of DEFAULT_PROMPTS) {
          await hybridDataProvider.aiPrompts.create(prompt);
        }
        const refreshedPrompts = await hybridDataProvider.aiPrompts.list();
        setPrompts(refreshedPrompts);
      } else {
        setPrompts(dbPrompts);
      }
    } catch (error) {
      debugLogger.error('Failed to load prompts:', error);
    }
  };

  const loadAnalysisHistory = async () => {
    try {
      const history = await hybridDataProvider.aiAnalysisReports.list();
      setAnalysisHistory(history);
    } catch (error) {
      debugLogger.error('Failed to load analysis history:', error);
    }
  };

  const filteredContacts = useMemo(
    () => contacts.filter(contact => selectedContactIds.includes(contact.id)),
    [contacts, selectedContactIds]
  );

  const handleSavePrompt = async () => {
    if (!promptForm.name.trim() || !promptForm.content.trim()) {
      showToast('error', t('error'), t('pleaseFillRequiredFields') || 'Please fill in required fields (name and content)');
      return;
    }

    try {
      if (editingPrompt && editingPrompt.id) {
        await hybridDataProvider.aiPrompts.update(editingPrompt.id, promptForm);
        showToast('success', t('success'), t('promptUpdated'));
      } else {
        await hybridDataProvider.aiPrompts.create(promptForm);
        showToast('success', t('success'), t('promptCreated'));
      }

      const updatedPrompts = await hybridDataProvider.aiPrompts.list();
      setPrompts(updatedPrompts);
      setEditingPrompt(null);
      setPromptForm({ ...INITIAL_PROMPT_FORM });
    } catch (error) {
      debugLogger.error('Failed to save prompt:', error);
      showToast('error', t('error'), errorText(error, t, t('apiErrorUnexpected')));
    }
  };

  const handleEditPrompt = (prompt) => {
    setEditingPrompt(prompt);
    setPromptForm({
      name: prompt.name,
      content: prompt.content,
      type: prompt.type,
      description: prompt.description || ''
    });
  };

  const handleCreatePrompt = () => {
    setEditingPrompt({});
    setPromptForm({ ...INITIAL_PROMPT_FORM });
  };

  const handleDeletePrompt = (promptId) => {
    const prompt = prompts.find(p => p.id === promptId);
    setDeletePromptState({
      isOpen: true,
      promptId,
      promptName: prompt?.name || ''
    });
  };

  const handleConfirmDeletePrompt = async () => {
    if (deletePromptState.promptId) {
      try {
        await hybridDataProvider.aiPrompts.delete(deletePromptState.promptId);
        const updatedPrompts = await hybridDataProvider.aiPrompts.list();
        setPrompts(updatedPrompts);
        showToast('success', t('success'), t('promptDeleted'));
      } catch (error) {
        debugLogger.error('Failed to delete prompt:', error);
        showToast('error', t('error'), errorText(error, t, t('apiErrorUnexpected')));
      }
    }
    setDeletePromptState(INITIAL_DELETE_PROMPT);
  };

  const handleCancelDeletePrompt = () => {
    setDeletePromptState(INITIAL_DELETE_PROMPT);
  };

  const handleDeleteHistory = (historyId) => {
    const history = analysisHistory.find(h => h.id === historyId);
    setDeleteHistoryState({
      isOpen: true,
      historyId,
      historyTitle: history?.title || ''
    });
  };

  const handleConfirmDeleteHistory = async () => {
    if (deleteHistoryState.historyId) {
      try {
        await hybridDataProvider.aiAnalysisReports.delete(deleteHistoryState.historyId);
        const updatedHistory = await hybridDataProvider.aiAnalysisReports.list();
        setAnalysisHistory(updatedHistory);
        showToast('success', t('success'), t('deleteHistory'));
      } catch (error) {
        debugLogger.error('Failed to delete history:', error);
        showToast('error', t('error'), errorText(error, t, t('apiErrorUnexpected')));
      }
    }
    setDeleteHistoryState(INITIAL_DELETE_HISTORY);
  };

  const handleCancelDeleteHistory = () => {
    setDeleteHistoryState(INITIAL_DELETE_HISTORY);
  };

  const handleRunAnalysis = async () => {
    if (filteredContacts.length === 0) {
      showToast('error', t('error'), t('noContactsSelected'));
      return;
    }

    if (!selectedPrompt) {
      showToast('error', t('error'), t('promptRequiredFirst'));
      return;
    }

    setLoading(true);
    setStreamingContent('');
    setIsStreaming(false);
    setCurrentAnalysis({ status: 'processing', progress: 0 });

    let fullMarkdownContent = '';
    let buildResult = null;
    let received = false;
    // The part of a report that did arrive stays on the page, marked, and is never saved.
    const showIncomplete = () => {
      if (received || !buildResult || !fullMarkdownContent.trim()) return false;
      setAnalysisResults([{ ...buildResult(), status: 'incomplete', createdAt: new Date().toISOString() }]);
      return true;
    };

    try {
      const contactIds = filteredContacts.map(contact => contact.id);
      setCurrentAnalysis({ status: 'analyzing', progress: 25 });

      const contactMessages = await aiChatService.getMessagesForContacts(contactIds, {
        count: messageCount
      });

      setCurrentAnalysis({ status: 'analyzing', progress: 50 });
      const successfulMessages = contactMessages.filter(cm => cm.messages.length > 0);

      if (successfulMessages.length === 0) {
        const failedMessages = contactMessages.filter(cm => cm.messages.length === 0);
        const errorCount = failedMessages.length;
        throw new Error(`No messages found for analysis. ${errorCount > 0 ? `${errorCount} contacts returned no messages.` : 'Try adjusting the message count or selecting different contacts.'}`);
      }

      const prompt = prompts.find(p => p.id === selectedPrompt);

      if (!prompt) {
        throw new Error('Selected prompt not found. Please select a valid analysis prompt.');
      }

      const analysisRequest = {
        contacts: filteredContacts.map(c => ({ id: c.id, name: c.name, phone: c.phone })),
        messageCount: successfulMessages.reduce((sum, cm) => sum + cm.messages.length, 0),
        promptId: prompt.id,
        promptName: prompt.name,
        promptContent: prompt.content,
        messages: successfulMessages.flatMap(cm => cm.messages)
      };

      setCurrentAnalysis({ status: 'analyzing', progress: 75 });

      buildResult = () => ({
        title: `${t('aiAnalysis')} - ${prompt.name}`,
        description: t('analysisSummary', { contacts: filteredContacts.length, messages: analysisRequest.messageCount }),
        promptId: prompt.id,
        promptName: prompt.name,
        promptType: prompt.type,
        contacts: filteredContacts.map(c => ({ id: c.id, name: c.name, phone: c.phone })),
        messageCount: analysisRequest.messageCount,
        markdownContent: fullMarkdownContent,
        results: {
          summary: t('analysisComplete'),
          insights: [],
          recommendations: [],
          metrics: {
            totalContacts: filteredContacts.length,
            totalMessages: analysisRequest.messageCount,
            sentimentScore: 0,
            engagementRate: '0%'
          }
        },
        contactDetails: successfulMessages.map(cm => {
          const contact = filteredContacts.find(c => c.id === cm.contactId);
          const stats = aiChatService.getMessageStats(cm.messages);
          return {
            contactId: cm.contactId,
            contactName: contact?.name || t('unknown'),
            messageCount: cm.messages.length,
            stats: {
              totalMessages: stats.totalMessages,
              dateRange: stats.dateRange,
              senders: stats.senders,
              mediaCount: stats.mediaCount
            },
            error: cm.error
          };
        }),
        status: 'completed'
      });

      // No automatic retry: every request uses AI credits, also when it fails.
      await aiChatService.analyzeConversations(analysisRequest, {
        onStart: () => {
          setCurrentAnalysis({ status: 'analyzing', progress: 80 });
          setIsStreaming(true);
          setStreamingContent('');
        },
        onChunk: (chunk) => {
          fullMarkdownContent += chunk;
          setStreamingContent(fullMarkdownContent);
          setCurrentAnalysis({ status: 'analyzing', progress: 85 });
        },
        onEnd: () => {
          setCurrentAnalysis({ status: 'analyzing', progress: 95 });
          setIsStreaming(false);
          setStreamingContent(fullMarkdownContent);
        }
      });

      received = true;
      const result = buildResult();
      debugLogger.log('[AI REPORT]', result);
      await hybridDataProvider.aiAnalysisReports.create(result);

      const currentPrompt = await hybridDataProvider.aiPrompts.get(prompt.id);
      if (currentPrompt) {
        await hybridDataProvider.aiPrompts.update(prompt.id, {
          ...currentPrompt,
          usageCount: (currentPrompt.usageCount || 0) + 1
        });
      }

      const updatedHistory = await hybridDataProvider.aiAnalysisReports.list();
      setAnalysisHistory(updatedHistory);

      setAnalysisResults([result]);
      setCurrentAnalysis({ status: 'complete', progress: 100 });
      showToast('success', t('success'), t('analysisComplete'));
    } catch (error) {
      debugLogger.error('AI Analysis failed:', error);
      setCurrentAnalysis({ status: 'error' });
      setStreamingContent('');
      setIsStreaming(false);

      const keptPart = showIncomplete();
      // A billing, verification, or sign-in dialog is already open and explains the failure.
      if (
        isPaywallErrorCode(error?.code) ||
        error?.code === EMAIL_VERIFICATION_REQUIRED ||
        error?.code === 'SIGN_IN_REQUIRED' ||
        error?.data?.dialogOpened
      ) {
        return;
      }

      const rawMessage = typeof error?.message === 'string' ? error.message : '';
      let errorMessage = t('analysisFailed') || 'Analysis failed';
      let errorDetails = rawMessage || t('unknownError');

      if (error?.code === 'STREAM_INTERRUPTED' || keptPart) {
        errorMessage = t('analysisInterrupted');
        errorDetails = t(keptPart ? 'analysisInterruptedPartMessage' : 'analysisInterruptedMessage');
      } else if (error?.code === 'SESSION_CHANGED') {
        errorDetails = t('analysisFailedMessage') || 'An unexpected error occurred during analysis. Please try again.';
      } else if (rawMessage.includes('timeout') || rawMessage.includes('timed out')) {
        errorMessage = t('analysisTimeout') || 'Analysis Timeout';
        errorDetails = t('analysisTimeoutMessage') || 'The analysis request timed out. Please try again with fewer contacts or messages.';
      } else if (rawMessage.includes('network') || rawMessage.includes('fetch') || rawMessage.includes('ERR_NETWORK')) {
        errorMessage = t('networkError') || 'Network Error';
        errorDetails = t('networkErrorMessage') || 'Unable to connect to the AI service. Please check your internet connection and try again.';
      } else if (error?.status === 429 || rawMessage.includes('rate limit') || rawMessage.includes('429')) {
        errorMessage = t('rateLimitError') || 'Rate Limit Exceeded';
        errorDetails = t('rateLimitErrorMessage') || 'Too many requests. Please wait a moment and try again.';
      } else if (rawMessage.includes('API key') || rawMessage.includes('authentication') || rawMessage.includes('401')) {
        errorMessage = t('authError') || 'Authentication Error';
        errorDetails = t('authErrorMessage') || 'Unable to authenticate with the AI service. Please check your API configuration.';
      } else if (error?.status >= 500 || rawMessage.includes('server error') || rawMessage.includes('500') || rawMessage.includes('502') || rawMessage.includes('503')) {
        errorMessage = t('serverError') || 'Server Error';
        errorDetails = t('serverErrorMessage') || 'The AI service is temporarily unavailable. Please try again later.';
      } else if (rawMessage.includes('No messages found') || rawMessage.includes('No data')) {
        errorMessage = t('noDataError') || 'No Data Available';
        errorDetails = t('noDataErrorMessage') || 'No messages found for the selected contacts. Try selecting different contacts or adjusting the message count.';
      } else {
        errorDetails = error?.code === 'AI_STREAM_ERROR' ? t('analysisFailedMessage') : errorText(error, t, t('analysisFailedMessage'));
      }

      showToast('error', errorMessage, errorDetails, 8000);

      debugLogger.error('Technical error details:', {
        error: error.message,
        stack: error.stack,
        timestamp: new Date().toISOString(),
        contactCount: filteredContacts.length,
        messageCount,
        promptId: selectedPrompt
      });
    } finally {
      setLoading(false);
      setIsStreaming(false);
      if (streamUpdateRef.current) {
        clearTimeout(streamUpdateRef.current);
      }
    }
  };

  const handlePromptModalClose = () => {
    setEditingPrompt(null);
    setPromptForm({ ...INITIAL_PROMPT_FORM });
  };

  const handlePromptFieldChange = (field, value) => {
    setPromptForm(prev => ({ ...prev, [field]: value }));
  };

  const viewHistoryItem = (item) => {
    setHistoryDetailModal({ isOpen: true, item });
  };

  const closeHistoryDetailModal = () => {
    setHistoryDetailModal({ isOpen: false, item: null });
  };

  return {
    activeTab,
    setActiveTab,
    contacts,
    selectedContactIds,
    setSelectedContactIds,
    messageCount,
    setMessageCount,
    selectedPrompt,
    setSelectedPrompt,
    prompts,
    analysisResults,
    analysisHistory,
    loading,
    currentAnalysis,
    streamingContent,
    isStreaming,
    streamingContainerRef,
    toast,
    closeToast,
    showToast,
    typewriterContent,
    handleRunAnalysis,
    editingPrompt,
    promptForm,
    handlePromptFieldChange,
    handlePromptModalClose,
    handleSavePrompt,
    handleCreatePrompt,
    handleEditPrompt,
    handleDeletePrompt,
    deletePromptState,
    handleCancelDeletePrompt,
    handleConfirmDeletePrompt,
    deleteHistoryState,
    handleDeleteHistory,
    handleCancelDeleteHistory,
    handleConfirmDeleteHistory,
    viewHistoryItem,
    historyDetailModal,
    closeHistoryDetailModal,
  };
};

export default useAIAnalysis;
