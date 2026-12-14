import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { debugLogger } from '../../../utils/debug';
import { Hash, Mail, Calendar, User } from 'lucide-react';
import { getDataProvider } from '../../../services/dataProvider';
import { apiClient } from '../../../services/apiClient';
import { authService } from '../../../services/authService';
import {
  generateRelativeTimeString,
  getMessageType,
  parseRelativeTimeToComponents,
  parseStructuredMessage
} from '../../../utils/functions';
import {
  readFileAsDataURL,
  calculateFileChecksum,
  calculateChecksumFromUrl,
  fetchMediaAsDataUrl,
} from '../../../utils/common';
import {
  exportRecords,
  normalizeField,
  parseBoolean,
  readCsvFile,
  readJsonFile,
} from '../../../utils/configTransfer';

const createDefaultListSection = () => ({
  title: '',
  rows: [{
    rowId: '',
    title: '',
    description: ''
  }]
});

const createDefaultListConfig = () => ({
  buttonText: '',
  description: '',
  title: '',
  footer: '',
  sections: [createDefaultListSection()]
});

const createDefaultEventConfig = () => ({
  name: '',
  description: '',
  startTime: '',
  endTime: '',
  location: {
    degreesLatitude: '',
    degreesLongitude: '',
    name: ''
  },
  callType: ''
});

const createDefaultFormData = () => ({
  name: '',
  content: '',
  messageType: 'text',
  category: 'custom',
  workflowId: '',
  listConfig: createDefaultListConfig(),
  eventConfig: createDefaultEventConfig(),
  messageMedia: []
});

export const useMessageTemplatesPage = ({ t, showToast, showConfirm, onPageChange }) => {
  const [templates, setTemplates] = useState([]);
  const [filteredTemplates, setFilteredTemplates] = useState([]);
  const [workflows, setWorkflows] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isPreviewModalOpen, setIsPreviewModalOpen] = useState(false);
  const [currentTemplate, setCurrentTemplate] = useState(null);
  const [loading, setLoading] = useState(true);
  const [formData, setFormData] = useState(createDefaultFormData);
  const [isRandomTextMode, setIsRandomTextMode] = useState(false);
  const [randomTexts, setRandomTexts] = useState(['']);
  const [isGeneratingVariations, setIsGeneratingVariations] = useState(false);
  const [startTimeMode, setStartTimeMode] = useState('absolute');
  const [endTimeMode, setEndTimeMode] = useState('absolute');
  const [startTimeRelative, setStartTimeRelative] = useState({ base: 'TODAY', offset: '1', unit: 'D' });

  // Prompt state for confirm dialogs
  const [promptState, setPromptState] = useState({
    isOpen: false,
    title: '',
    message: '',
    type: 'info',
    confirmText: 'Confirm',
    cancelText: 'Cancel',
    placeholder: '',
    defaultValue: '',
    inputType: 'text',
    required: false,
    maxLength: null,
    validation: null,
    variant: 'default',
    onConfirm: null,
    onCancel: null
  });
  const [endTimeRelative, setEndTimeRelative] = useState({ base: 'TODAY', offset: '1', unit: 'D' });

  // Media-related states
  const fileInputRef = useRef(null);
  const [showImagePreview, setShowImagePreview] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState(null);
  const [previewingMedia, setPreviewingMedia] = useState(null);

  const categories = useMemo(() => ([
    { value: 'all', label: t('templateAllCategories'), color: 'gray' },
    { value: 'greeting', label: t('templateCategoryGreeting'), color: 'blue' },
    { value: 'promotion', label: t('templateCategoryPromotion'), color: 'green' },
    { value: 'reminder', label: t('templateCategoryReminder'), color: 'yellow' },
    { value: 'followup', label: t('templateCategoryFollowUp'), color: 'purple' },
    { value: 'announcement', label: t('templateCategoryAnnouncement'), color: 'red' },
    { value: 'custom', label: t('templateCategoryCustom'), color: 'gray' }
  ]), [t]);

  const categoryColorMap = useMemo(() => (
    categories.reduce((map, category) => {
      map[category.value] = category.color;
      return map;
    }, {})
  ), [categories]);

  const getCategoryColor = useCallback((category) => categoryColorMap[category] || 'gray', [categoryColorMap]);
  const getCategoryLabel = useCallback((category) => categories.find(c => c.value === category)?.label || category, [categories]);

  const placeholders = useMemo(() => ([
    { key: 'name', label: t('placeholderName') || 'Name', icon: User },
    { key: 'phone', label: t('placeholderPhone') || 'Phone', icon: Hash },
    { key: 'email', label: t('placeholderEmail') || 'Email', icon: Mail },
    { key: 'date', label: t('placeholderDate') || 'Date', icon: Calendar },
    { key: 'time', label: t('placeholderTime') || 'Time', icon: Calendar }
  ]), [t]);

  const resetForm = useCallback(() => {
    setFormData(createDefaultFormData());
    setStartTimeMode('absolute');
    setEndTimeMode('absolute');
    setStartTimeRelative({ base: 'TODAY', offset: '1', unit: 'D' });
    setEndTimeRelative({ base: 'TODAY', offset: '1', unit: 'D' });
    setIsRandomTextMode(false);
    setRandomTexts(['']);
    setCurrentTemplate(null);
    setShowImagePreview(false);
    setPreviewImageUrl(null);
    setPreviewingMedia(null);
  }, []);

  const closeModal = useCallback(() => {
    setIsCreateModalOpen(false);
    setIsEditModalOpen(false);
    setIsPreviewModalOpen(false);
    resetForm();
  }, [resetForm]);

  const hidePrompt = useCallback(() => {
    setPromptState(prev => ({ ...prev, isOpen: false }));
  }, []);

  useEffect(() => {
    const loadData = async () => {
      try {
        const workflowsData = await getDataProvider().actions.list();
        const customWorkflows = workflowsData.filter(workflow => !workflow.isDefault);
        setWorkflows(customWorkflows);

        const templatesData = await getDataProvider().messages.list();
        const transformedTemplates = templatesData.map(template => ({
          id: template.id,
          name: template.template,
          content: template.content,
          category: template.subject || template.category || 'custom',
          workflowId: template.workflowId,
          isActive: template.isActive !== false,
          createdAt: template.createdAt ? new Date(template.createdAt) : new Date()
        }));

        setTemplates(transformedTemplates);
        setLoading(false);
      } catch (error) {
        debugLogger.error('Failed to load data:', error);
        showToast(t('error'), 'error');
        setLoading(false);
      }
    };

    loadData();
  }, [showToast, t]);

  useEffect(() => {
    let filtered = templates;

    if (searchTerm) {
      filtered = filtered.filter(template =>
        template.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        template.content.toLowerCase().includes(searchTerm.toLowerCase())
      );
    }

    if (selectedCategory !== 'all') {
      filtered = filtered.filter(template => template.category === selectedCategory);
    }

    setFilteredTemplates(filtered);
  }, [templates, searchTerm, selectedCategory]);

  const addRandomText = useCallback(() => {
    setRandomTexts(prev => [...prev, '']);
  }, []);

  const removeRandomText = useCallback((index) => {
    setRandomTexts(prev => prev.length <= 1 ? prev : prev.filter((_, i) => i !== index));
  }, []);

  const updateRandomText = useCallback((index, value) => {
    setRandomTexts(prev => prev.map((text, i) => (i === index ? value : text)));
  }, []);

  const insertAtCursor = useCallback((textarea, textToInsert) => {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const value = textarea.value;
    const newValue = value.substring(0, start) + textToInsert + value.substring(end);

    setFormData(prev => ({ ...prev, content: newValue }));

    setTimeout(() => {
      textarea.focus();
      textarea.selectionStart = textarea.selectionEnd = start + textToInsert.length;
    }, 0);
  }, []);

  const handlePlaceholderClick = useCallback((placeholder) => {
    const textarea = document.getElementById('template-content-textarea');
    if (textarea) {
      insertAtCursor(textarea, placeholder);
    }
  }, [insertAtCursor]);

  const handleCreateTemplate = useCallback(() => {
    resetForm();
    setIsCreateModalOpen(true);
  }, [resetForm]);

  const handleBulkMessage = useCallback((template) => {
    sessionStorage.setItem('selectedTemplateId', template.id);
    if (onPageChange) {
      onPageChange('bulk-message');
    }
  }, [onPageChange]);

  const handleGenerateVariations = useCallback(async () => {
    const baseText = randomTexts.find(text => text.trim());

    if (!baseText || !baseText.trim()) {
      showToast(t('pleaseEnterTextFirst') || 'Please enter at least one text variation first', 'error');
      return;
    }

    setIsGeneratingVariations(true);

    try {
      const response = await apiClient.request('/user/ai/generateTextVariations', {
        method: 'POST',
        body: {
          text: baseText.trim(),
          count: 5
        }
      });

      if (response.data && response.data.messages && Array.isArray(response.data.messages)) {
        setRandomTexts(response.data.messages);
        showToast(t('variationsGeneratedSuccessfully') || 'Text variations generated successfully', 'success');
      } else {
        throw new Error('Invalid response format');
      }
    } catch (error) {
      debugLogger.error('Error generating variations:', error);
      showToast(error.message || t('failedToGenerateVariations') || 'Failed to generate text variations', 'error');
    } finally {
      setIsGeneratingVariations(false);
    }
  }, [randomTexts, showToast, t]);

  const updateListSection = useCallback((sectionIndex, field, value) => {
    setFormData(prev => ({
      ...prev,
      listConfig: {
        ...prev.listConfig,
        sections: prev.listConfig.sections.map((section, index) =>
          index === sectionIndex ? { ...section, [field]: value } : section
        )
      }
    }));
  }, []);

  const addListSection = useCallback(() => {
    setFormData(prev => ({
      ...prev,
      listConfig: {
        ...prev.listConfig,
        sections: [...prev.listConfig.sections, createDefaultListSection()]
      }
    }));
  }, []);

  const removeListSection = useCallback((sectionIndex) => {
    setFormData(prev => ({
      ...prev,
      listConfig: {
        ...prev.listConfig,
        sections: prev.listConfig.sections.filter((_, index) => index !== sectionIndex)
      }
    }));
  }, []);

  const updateListRow = useCallback((sectionIndex, rowIndex, field, value) => {
    setFormData(prev => ({
      ...prev,
      listConfig: {
        ...prev.listConfig,
        sections: prev.listConfig.sections.map((section, secIndex) =>
          secIndex === sectionIndex
            ? {
                ...section,
                rows: section.rows.map((row, rowIdx) =>
                  rowIdx === rowIndex ? { ...row, [field]: value } : row
                )
              }
            : section
        )
      }
    }));
  }, []);

  const addListRow = useCallback((sectionIndex) => {
    setFormData(prev => ({
      ...prev,
      listConfig: {
        ...prev.listConfig,
        sections: prev.listConfig.sections.map((section, index) =>
          index === sectionIndex
            ? {
                ...section,
                rows: [...section.rows, { rowId: '', title: '', description: '' }]
              }
            : section
        )
      }
    }));
  }, []);

  const removeListRow = useCallback((sectionIndex, rowIndex) => {
    setFormData(prev => ({
      ...prev,
      listConfig: {
        ...prev.listConfig,
        sections: prev.listConfig.sections.map((section, secIndex) =>
          secIndex === sectionIndex
            ? {
                ...section,
                rows: section.rows.filter((_, index) => index !== rowIndex)
              }
            : section
        )
      }
    }));
  }, []);

  const validateEventTimes = useCallback(() => {
    if (formData.messageType !== 'event') return true;

    const { startTime, endTime } = formData.eventConfig;

    if (!endTime && endTimeMode === 'absolute') return true;
    if (endTimeMode === 'relative' && !endTimeRelative.offset) return true;

    if (startTimeMode === 'absolute' && endTimeMode === 'absolute') {
      if (!startTime || !endTime) return true;
      return new Date(endTime) > new Date(startTime);
    }

    const getRelativeTimeInMinutes = (relativeData) => {
      const { base, offset, unit } = relativeData;
      void base;
      const offsetNum = parseInt(offset, 10);
      let offsetInHours = 0;
      if (unit === 'H') offsetInHours = offsetNum;
      else if (unit === 'M') offsetInHours = offsetNum / 60;
      else offsetInHours = offsetNum * 24;
      return offsetInHours;
    };

    if (startTimeMode === 'relative' && endTimeMode === 'relative') {
      if (endTimeRelative.base === 'START') {
        return parseInt(endTimeRelative.offset, 10) > 0;
      }

      if (startTimeRelative.base === endTimeRelative.base) {
        const startHours = getRelativeTimeInMinutes(startTimeRelative);
        const endHours = getRelativeTimeInMinutes(endTimeRelative);
        return endHours > startHours;
      }

      return true;
    }

    return true;
  }, [endTimeMode, endTimeRelative, formData, startTimeMode, startTimeRelative]);

  const handleEditTemplate = useCallback((template) => {
    setCurrentTemplate(template);

    const messageType = getMessageType(template.content);
    const parsedContent = parseStructuredMessage(template.content);

    let startTimeComponents = null;
    let endTimeComponents = null;

    if (messageType === 'event' && parsedContent) {
      startTimeComponents = parseRelativeTimeToComponents(parsedContent.startTime);
      endTimeComponents = parseRelativeTimeToComponents(parsedContent.endTime);
    }

    if (messageType === 'random-text' && parsedContent && Array.isArray(parsedContent)) {
      setIsRandomTextMode(true);
      setRandomTexts(parsedContent);
    } else {
      setIsRandomTextMode(false);
      setRandomTexts(['']);
    }

    setFormData({
      name: template.name,
      content: messageType === 'text' || messageType === 'random-text' ? (messageType === 'text' ? template.content : '') : '',
      messageType: messageType === 'random-text' ? 'text' : messageType,
      category: template.category,
      workflowId: template.workflowId || '',
      listConfig: messageType === 'list' && parsedContent ? parsedContent : createDefaultListConfig(),
      eventConfig: messageType === 'event' && parsedContent ? parsedContent : createDefaultEventConfig(),
      messageMedia: messageType === 'media' && parsedContent ? (parsedContent.mediaFiles || []) : []
    });

    requestAnimationFrame(() => {
      if (messageType === 'event') {
        if (startTimeComponents) {
          setStartTimeMode('relative');
          setStartTimeRelative(startTimeComponents);
        } else {
          setStartTimeMode('absolute');
          setStartTimeRelative({ base: 'TODAY', offset: '', unit: 'D' });
        }

        if (endTimeComponents) {
          setEndTimeMode('relative');
          setEndTimeRelative(endTimeComponents);
        } else {
          setEndTimeMode('absolute');
          setEndTimeRelative({ base: 'START', offset: '', unit: 'H' });
        }
      } else {
        setStartTimeMode('absolute');
        setEndTimeMode('absolute');
        setStartTimeRelative({ base: 'TODAY', offset: '', unit: 'D' });
        setEndTimeRelative({ base: 'START', offset: '', unit: 'H' });
      }

      requestAnimationFrame(() => {
        setIsEditModalOpen(true);
      });
    });
  }, []);

  const handleDuplicateTemplate = useCallback((template) => {
    const messageType = getMessageType(template.content);
    const parsedContent = parseStructuredMessage(template.content);

    let startTimeComponents = null;
    let endTimeComponents = null;

    if (messageType === 'event' && parsedContent) {
      startTimeComponents = parseRelativeTimeToComponents(parsedContent.startTime);
      endTimeComponents = parseRelativeTimeToComponents(parsedContent.endTime);
    }

    setFormData({
      name: `${template.name} (Copy)`,
      content: messageType === 'text' ? template.content : '',
      messageType,
      category: template.category || 'custom',
      workflowId: template.workflowId || '',
      listConfig: messageType === 'list' && parsedContent ? parsedContent : createDefaultListConfig(),
      eventConfig: messageType === 'event' && parsedContent ? parsedContent : createDefaultEventConfig(),
      messageMedia: messageType === 'media' && parsedContent ? (parsedContent.mediaFiles || []) : []
    });

    requestAnimationFrame(() => {
      if (messageType === 'event') {
        if (startTimeComponents) {
          setStartTimeMode('relative');
          setStartTimeRelative(startTimeComponents);
        } else {
          setStartTimeMode('absolute');
          setStartTimeRelative({ base: 'TODAY', offset: '', unit: 'D' });
        }

        if (endTimeComponents) {
          setEndTimeMode('relative');
          setEndTimeRelative(endTimeComponents);
        } else {
          setEndTimeMode('absolute');
          setEndTimeRelative({ base: 'START', offset: '', unit: 'H' });
        }
      } else {
        setStartTimeMode('absolute');
        setEndTimeMode('absolute');
        setStartTimeRelative({ base: 'TODAY', offset: '', unit: 'D' });
        setEndTimeRelative({ base: 'START', offset: '', unit: 'H' });
      }

      requestAnimationFrame(() => {
        setIsCreateModalOpen(true);
        showToast(t('templateCopied'), 'success');
      });
    });
  }, [showToast, t]);

  const handlePreviewTemplate = useCallback((template) => {
    setCurrentTemplate(template);
    setIsPreviewModalOpen(true);
  }, []);

  const handleDeleteTemplate = useCallback(async (template) => {
    const confirmed = await showConfirm({
      title: t('confirmDelete') || 'Confirm Delete',
      message: t('templateDeleteConfirm') || `Are you sure you want to delete "${template.name}"? This action cannot be undone.`,
      type: 'warning',
      confirmText: t('delete') || 'Delete',
      cancelText: t('cancel') || 'Cancel'
    });

    if (!confirmed) return;

    try {
      await getDataProvider().messages.delete(template.id);
      setTemplates(prev => prev.filter(tpl => tpl.id !== template.id));
      showToast(t('templateDeleteSuccess'), 'success');
    } catch (error) {
      debugLogger.error('Failed to delete template:', error);
      showToast(t('error'), 'error');
    }
  }, [showConfirm, showToast, t]);

  const handleExportTemplates = useCallback((format = 'json') => {
    if (templates.length === 0) {
      showToast(t('noTemplatesToExport') || 'No message templates to export', 'warning');
      return;
    }

    try {
      const exportData = templates.map(template => ({
        id: template.id,
        template: template.name,
        subject: template.category || 'custom',
        content: template.content,
        isActive: template.isActive !== false,
        workflowId: template.workflowId || undefined
      }));
      exportRecords({
        format,
        rows: exportData,
        columns: [
          { key: 'id', header: 'id' },
          { key: 'template', header: 'template' },
          { key: 'subject', header: 'subject' },
          { key: 'content', header: 'content' },
          { key: 'isActive', header: 'isActive' },
          { key: 'workflowId', header: 'workflowId' },
        ],
        filenameBase: 'wa-plus-message-templates',
      });
      showToast(t('templatesExported') || 'Message templates exported', 'success');
    } catch (error) {
      debugLogger.error('Failed to export message templates:', error);
      showToast(t('exportFailed') || 'Export failed', 'error');
    }
  }, [showToast, t, templates]);

  const handleImportTemplates = useCallback(async (file, format = 'json') => {
    try {
      const rawItems = format === 'csv' ? await readCsvFile(file) : await readJsonFile(file);
      const importedTemplates = rawItems
        .map((item) => ({
          id: normalizeField(item, ['id', 'ID']) || undefined,
          template: normalizeField(item, ['template', 'Template', 'name', 'Name']) || '',
          subject: normalizeField(item, ['subject', 'Subject', 'category', 'Category']) || 'custom',
          content: normalizeField(item, ['content', 'Content']) || '',
          isActive: parseBoolean(normalizeField(item, ['isActive', 'Is Active', 'active', 'Active']), true),
          workflowId: normalizeField(item, ['workflowId', 'Workflow ID', 'workflow', 'Workflow']) || undefined,
        }))
        .filter((item) => item.template || item.content);

      if (importedTemplates.length === 0) {
        throw new Error(t('noTemplatesToImport') || 'No valid message templates found');
      }

      await getDataProvider().messages.bulkUpsert(importedTemplates);

      const templatesData = await getDataProvider().messages.list();
      const transformedTemplates = templatesData.map(template => ({
        id: template.id,
        name: template.template,
        content: template.content,
        category: template.subject || template.category || 'custom',
        workflowId: template.workflowId,
        isActive: template.isActive !== false,
        createdAt: template.createdAt ? new Date(template.createdAt) : new Date()
      }));

      setTemplates(transformedTemplates);
      showToast(t('templatesImported') || `Imported ${importedTemplates.length} message templates`, 'success');
    } catch (error) {
      debugLogger.error('Failed to import message templates:', error);
      showToast(error.message || t('importFailed') || 'Import failed', 'error');
    }
  }, [showToast, t]);

  const handleSaveTemplate = useCallback(async () => {
    if (!formData.name.trim()) {
      showToast(t('templateNameRequired'), 'error');
      return;
    }

    if (formData.messageType === 'text' && !isRandomTextMode && !formData.content.trim()) {
      showToast(t('templateContentRequired'), 'error');
      return;
    }

    if (formData.messageType === 'list') {
      const hasValidRows = formData.listConfig.sections.some(section =>
        section.rows.some(row => row.title.trim())
      );

      if (!formData.listConfig.buttonText.trim() || !formData.listConfig.description.trim() || !hasValidRows) {
        showToast(t('listMessageConfigRequired'), 'error');
        return;
      }
    }

    if (formData.messageType === 'event') {
      if (!formData.eventConfig.name.trim() || !formData.eventConfig.description.trim()) {
        showToast(t('eventMessageConfigRequired') || 'Event name, description, and start time are required', 'error');
        return;
      }

      if (startTimeMode === 'absolute' && !formData.eventConfig.startTime) {
        showToast(t('eventMessageConfigRequired') || 'Event name, description, and start time are required', 'error');
        return;
      }

      if (startTimeMode === 'relative' && (!startTimeRelative.base || !startTimeRelative.offset)) {
        showToast(t('eventMessageConfigRequired') || 'Event name, description, and start time are required', 'error');
        return;
      }

      if (!validateEventTimes()) {
        showToast('End time must be after start time', 'error');
        return;
      }
    }

    if (formData.messageType === 'media') {
      if (!formData.messageMedia || formData.messageMedia.length === 0) {
        showToast('Please add at least one media file', 'error');
        return;
      }
    }

    if (isRandomTextMode && randomTexts.every(text => !text.trim())) {
      showToast(t('templateContentRequired'), 'error');
      return;
    }

    try {
      let content;
      if (formData.messageType === 'list') {
        content = JSON.stringify({
          ...formData.listConfig,
          messageType: 'list'
        });
      } else if (formData.messageType === 'event') {
        const startTimeValue = startTimeMode === 'relative'
          ? generateRelativeTimeString(startTimeRelative)
          : formData.eventConfig.startTime;

        let endTimeValue = endTimeMode === 'relative'
          ? generateRelativeTimeString(endTimeRelative)
          : formData.eventConfig.endTime;

        if (endTimeMode === 'relative' && endTimeRelative.base === 'START') {
          endTimeValue = generateRelativeTimeString(endTimeRelative);
        }

        content = JSON.stringify({
          ...formData.eventConfig,
          startTime: startTimeValue,
          endTime: endTimeValue,
          messageType: 'event'
        });
      } else if (formData.messageType === 'media') {
        content = JSON.stringify({
          mediaFiles: formData.messageMedia || [],
          messageType: 'media'
        });
      } else {
        if (isRandomTextMode) {
          const validTexts = randomTexts.filter(text => text.trim());
          content = JSON.stringify(validTexts);
        } else {
          content = formData.content;
        }
      }

      const templatePayload = {
        template: formData.name,
        subject: formData.category,
        content,
        workflowId: formData.workflowId || undefined
      };

      if (isEditModalOpen && currentTemplate) {
        await getDataProvider().messages.update(currentTemplate.id, templatePayload);
        setTemplates(prev => prev.map(tpl => (
          tpl.id === currentTemplate.id
            ? { ...tpl, name: formData.name, content, category: formData.category, workflowId: formData.workflowId }
            : tpl
        )));
        showToast(t('templateSaveSuccess'), 'success');
      } else {
        const newTemplate = await getDataProvider().messages.create(templatePayload);
        const transformedTemplate = {
          id: newTemplate.id,
          name: newTemplate.template,
          content: newTemplate.content,
          category: newTemplate.subject || formData.category,
          workflowId: newTemplate.workflowId,
          isActive: newTemplate.isActive !== false,
          createdAt: new Date()
        };
        setTemplates(prev => [...prev, transformedTemplate]);
        showToast(t('templateSaveSuccess'), 'success');
      }

      closeModal();
    } catch (error) {
      debugLogger.error('Failed to save template:', error);
      showToast(t('error'), 'error');
    }
  }, [
    closeModal,
    currentTemplate,
    endTimeMode,
    endTimeRelative,
    formData,
    isEditModalOpen,
    isRandomTextMode,
    randomTexts,
    showToast,
    startTimeMode,
    startTimeRelative,
    t,
    validateEventTimes
  ]);

  // ==================== Media Handling Functions ====================

  const handleMediaUpload = useCallback(async (event) => {
    const input = event.target;
    const files = Array.from(input.files || []);

    for (const file of files) {
      if (!file.type.match(/^(image|video|audio)/) && file.type !== 'application/pdf') {
        showToast(t('error'), 'error');
        continue;
      }

      try {
        const [dataUrl, checksum] = await Promise.all([
          readFileAsDataURL(file),
          calculateFileChecksum(file)
        ]);

        setFormData(prev => ({
          ...prev,
          messageMedia: [
            ...(prev.messageMedia || []),
            {
              id: authService.generateUniqueId('media'),
              type: file.type,
              name: file.name,
              data: dataUrl,
              caption: { type: 'single', value: '' },
              checksum
            }
          ]
        }));
      } catch (error) {
        debugLogger.error('Failed to read file for upload:', error);
      }
    }

    input.value = '';
  }, [showToast, t]);

  const addMediaFromLibrary = useCallback(async (libraryMedia) => {
    const mediaArray = Array.isArray(libraryMedia) ? libraryMedia : [libraryMedia];
    if (!mediaArray.length) return;

    const LIBRARY_TYPE_MIME_MAP = {
      image: 'image/*',
      video: 'video/*',
      audio: 'audio/*',
      document: 'application/pdf',
      other: 'application/octet-stream'
    };

    const getLibraryMimeType = (media) => {
      if (media?.mimeType) {
        return media.mimeType;
      }
      const normalizedType = typeof media?.type === 'string' ? media.type.toLowerCase() : undefined;
      if (normalizedType && LIBRARY_TYPE_MIME_MAP[normalizedType]) {
        return LIBRARY_TYPE_MIME_MAP[normalizedType];
      }
      return 'application/octet-stream';
    };

    const getLibraryFileName = (media) => {
      return media?.name || media?.originalName || 'media-file';
    };

    const resolveLibraryMediaData = async (media) => {
      if (!media) return '';
      if (media.data) return media.data;
      if (media.url && (media.url.startsWith('http') || media.url.startsWith('data:'))) {
        return media.url;
      }
      return fetchMediaAsDataUrl(media.url || media.localPath || '');
    };

    const processedMedia = await Promise.all(
      mediaArray.map(async (media) => {
        try {
          const dataUrl = await resolveLibraryMediaData(media);
          if (!dataUrl) {
            throw new Error('Missing media data');
          }

          const resolvedMimeType = media?.mimeType || getLibraryMimeType(media);
          const checksum = media?.checksum || (media?.url ? await calculateChecksumFromUrl(media.url) : undefined);

          return {
            id: authService.generateUniqueId('media'),
            type: resolvedMimeType,
            mimeType: resolvedMimeType,
            name: getLibraryFileName(media),
            data: dataUrl,
            caption: { type: 'single', value: media.description || '' },
            libraryMediaId: media?.id,
            isUploaded: true,
            size: media?.size,
            sourceUrl: media?.url || media?.localPath || undefined,
            checksum
          };
        } catch (error) {
          debugLogger.error('Failed to load media from library:', error);
          return null;
        }
      })
    );

    const validMedia = processedMedia.filter(Boolean);
    if (!validMedia.length) {
      showToast(t('error'), 'error');
      throw new Error('No valid media files loaded from library');
    }

    setFormData(prev => {
      const existingChecksums = new Set((prev.messageMedia || []).map(item => item.checksum).filter(Boolean));
      const merged = [...(prev.messageMedia || [])];

      validMedia.forEach(media => {
        if (media?.checksum && existingChecksums.has(media.checksum)) {
          return;
        }
        merged.push(media);
        if (media?.checksum) {
          existingChecksums.add(media.checksum);
        }
      });

      return { ...prev, messageMedia: merged };
    });
  }, [showToast, t]);

  const removeMedia = useCallback((mediaId) => {
    setFormData(prev => ({
      ...prev,
      messageMedia: (prev.messageMedia || []).filter(m => m.id !== mediaId)
    }));
  }, []);

  const updateMediaCaption = useCallback((mediaId, caption) => {
    setFormData(prev => ({
      ...prev,
      messageMedia: (prev.messageMedia || []).map(m => {
        if (m.id === mediaId) {
          // Handle legacy format (string caption)
          if (!m.caption || typeof m.caption === 'string') {
            // Convert to new single format
            return { ...m, caption: { type: 'single', value: caption } };
          }
          // Preserve object structure for single mode
          if (m.caption?.type === 'single') {
            return { ...m, caption: { ...m.caption, value: caption } };
          }
          // For other modes, preserve existing structure
          return { ...m, caption };
        }
        return m;
      })
    }));
  }, []);

  const toggleCaptionVariationMode = useCallback((mediaId) => {
    setFormData(prev => ({
      ...prev,
      messageMedia: (prev.messageMedia || []).map(m => {
        if (m.id === mediaId) {
          const currentCaption = !m.caption || typeof m.caption === 'string'
            ? m.caption || ''
            : m.caption?.value || '';

          if (m.caption?.type === 'random') {
            return { ...m, caption: { type: 'single', value: currentCaption } };
          } else {
            return {
              ...m,
              caption: {
                type: 'random',
                value: currentCaption ? [currentCaption, '', ''] : ['', '', '']
              }
            };
          }
        }
        return m;
      })
    }));
  }, []);

  const updateCaptionVariation = useCallback((mediaId, index, value) => {
    setFormData(prev => ({
      ...prev,
      messageMedia: (prev.messageMedia || []).map(m => {
        if (m.id === mediaId && m.caption?.type === 'random' && Array.isArray(m.caption.value)) {
          const newVariations = [...m.caption.value];
          newVariations[index] = value;
          return { ...m, caption: { ...m.caption, value: newVariations } };
        }
        return m;
      })
    }));
  }, []);

  const addCaptionVariation = useCallback((mediaId) => {
    setFormData(prev => ({
      ...prev,
      messageMedia: (prev.messageMedia || []).map(m => {
        if (m.id === mediaId && m.caption?.type === 'random' && Array.isArray(m.caption.value)) {
          return {
            ...m,
            caption: { ...m.caption, value: [...m.caption.value, ''] }
          };
        }
        return m;
      })
    }));
  }, []);

  const removeCaptionVariation = useCallback((mediaId, index) => {
    setFormData(prev => ({
      ...prev,
      messageMedia: (prev.messageMedia || []).map(m => {
        if (m.id === mediaId && m.caption?.type === 'random' && Array.isArray(m.caption.value)) {
          const newVariations = m.caption.value.filter((_, i) => i !== index);
          if (newVariations.length < 1) {
            return { ...m, caption: { type: 'single', value: '' } };
          }
          return { ...m, caption: { ...m.caption, value: newVariations } };
        }
        return m;
      })
    }));
  }, []);

  const handleGenerateCaptionVariations = useCallback(async (mediaId) => {
    const media = (formData.messageMedia || []).find(m => m.id === mediaId);
    if (!media) return;

    let baseText = '';
    if (!media.caption || typeof media.caption === 'string') {
      baseText = media.caption || '';
    } else if (media.caption.type === 'single') {
      baseText = media.caption.value || '';
    } else if (media.caption.type === 'random' && Array.isArray(media.caption.value)) {
      const firstCaption = media.caption.value.find(text => text.trim());
      baseText = firstCaption || '';
    }

    if (!baseText.trim()) {
      showToast(t('info') || 'Info', t('pleaseEnterTextFirst') || 'Please enter text first', 'info');
      return;
    }

    try {
      const response = await apiClient.request('/user/ai/generateTextVariations', {
        method: 'POST',
        body: {
          text: baseText.trim(),
          count: 3
        }
      });

      if (response.data && response.data.messages && Array.isArray(response.data.messages)) {
        setFormData(prev => ({
          ...prev,
          messageMedia: (prev.messageMedia || []).map(m => {
            if (m.id === mediaId) {
              return {
                ...m,
                caption: {
                  type: 'random',
                  value: response.data.messages
                }
              };
            }
            return m;
          })
        }));

        showToast(t('success') || 'Success', t('variationsGeneratedSuccessfully') || 'Caption variations generated successfully', 'success');
      } else {
        throw new Error('Invalid response format');
      }
    } catch (error) {
      debugLogger.error('Failed to generate caption variations:', error);
      showToast(t('error') || 'Error', error.message || t('failedToGenerateVariations') || 'Failed to generate variations', 'error');
    }
  }, [formData.messageMedia, showToast, t]);

  const openImagePreview = useCallback((mediaOrUrl) => {
    if (typeof mediaOrUrl === 'string') {
      setPreviewImageUrl(mediaOrUrl);
      setPreviewingMedia(null);
    } else {
      setPreviewImageUrl(mediaOrUrl.data);
      setPreviewingMedia(mediaOrUrl);
    }
    setShowImagePreview(true);
  }, []);

  const closeImagePreview = useCallback(() => {
    setShowImagePreview(false);
    setPreviewImageUrl('');
    setPreviewingMedia(null);
  }, []);

  return {
    loading,
    categories,
    getCategoryColor,
    getCategoryLabel,
    placeholders,
    templates: {
      filteredTemplates,
      allTemplates: templates,
      workflows
    },
    filters: {
      searchTerm,
      setSearchTerm,
      selectedCategory,
      setSelectedCategory
    },
    modals: {
      isCreateModalOpen,
      isEditModalOpen,
      isPreviewModalOpen,
      closeModal,
      promptState,
      hidePrompt
    },
    currentTemplate,
    form: {
      formData,
      setFormData,
      isRandomTextMode,
      setIsRandomTextMode,
      randomTexts,
      addRandomText,
      removeRandomText,
      updateRandomText,
      handlePlaceholderClick,
      handleGenerateVariations,
      isGeneratingVariations,
      startTimeMode,
      setStartTimeMode,
      endTimeMode,
      setEndTimeMode,
      startTimeRelative,
      setStartTimeRelative,
      endTimeRelative,
      setEndTimeRelative,
      updateListSection,
      addListSection,
      removeListSection,
      updateListRow,
      addListRow,
      removeListRow,
      setRandomTexts
    },
    media: {
      fileInputRef,
      showImagePreview,
      previewImageUrl,
      previewingMedia,
      closeImagePreview,
      handleMediaUpload,
      addMediaFromLibrary,
      removeMedia,
      updateMediaCaption,
      toggleCaptionVariationMode,
      updateCaptionVariation,
      addCaptionVariation,
      removeCaptionVariation,
      handleGenerateCaptionVariations,
      openImagePreview
    },
    actions: {
      handleCreateTemplate,
      handleEditTemplate,
      handleDuplicateTemplate,
      handlePreviewTemplate,
      handleDeleteTemplate,
      handleBulkMessage,
      handleExportTemplates,
      handleImportTemplates,
      handleSaveTemplate
    }
  };
};
