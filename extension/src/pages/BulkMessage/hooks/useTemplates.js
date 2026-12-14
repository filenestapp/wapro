import { useState, useCallback } from 'react';
import { debugLogger } from '../../../utils/debug';
import { messageService } from '../../../services/messageService';
import { getMessageType, parseStructuredMessage, parseRelativeTime, parseRelativeTimeToComponents, parseContent } from '../../../utils/functions';

/**
 * Custom hook for managing message templates
 * Handles template loading and selection with full message type support
 */
export const useTemplates = (showAlert, t, setMessageContent, setMessageType, setListConfig, setEventConfig, setIsRandomTextMode, setRandomTexts, setStartTimeMode, setEndTimeMode, setStartTimeRelative, setEndTimeRelative, setMessageMedia) => {
  const [messageTemplates, setMessageTemplates] = useState([]);
  const [selectedTemplate, setSelectedTemplate] = useState('');

  const loadTemplates = useCallback(async () => {
    try {
      const templates = await messageService.list();
      setMessageTemplates(templates);
    } catch (error) {
      debugLogger.error('Failed to load templates:', error);
      showAlert({
        title: t('error'),
        message: t('failedToLoadTemplates'),
        type: 'error'
      });
    }
  }, [showAlert, t]);

  const handleTemplateSelect = useCallback(async (templateId) => {
    setSelectedTemplate(templateId);
    if (templateId) {
      const template = messageTemplates.find(t => t.id === templateId);
      if (template) {
        // Determine message type and set appropriate state
        const {type: templateMessageType, content: templateContent} = parseContent(template.content);

        if (templateMessageType === 'list') {
          // Parse list message configuration
          const listConfig = templateContent;
          if (listConfig) {
            setMessageType('list');
            setListConfig(listConfig);
            setMessageContent(''); // Clear text content for list messages
          } else {
            // Fallback to text if parsing fails
            setMessageType('text');
            setMessageContent(template.content?.trim());
          }
        } else if (templateMessageType === 'event') {
          // Parse event message configuration
          const eventConfig = templateContent;
          if (eventConfig) {
            setMessageType('event');

            // Detect if times are relative or absolute and set appropriate mode
            const startTimeComponents = parseRelativeTimeToComponents(eventConfig.startTime);
            const endTimeComponents = parseRelativeTimeToComponents(eventConfig.endTime);

            // Set time modes
            if (startTimeComponents) {
              setStartTimeMode('relative');
              setStartTimeRelative(startTimeComponents);
            } else {
              setStartTimeMode('absolute');
            }

            if (endTimeComponents) {
              setEndTimeMode('relative');
              setEndTimeRelative(endTimeComponents);
            } else {
              setEndTimeMode('absolute');
            }

            // Parse relative time to actual datetime when loading template
            const parsedStartTime = parseRelativeTime(eventConfig.startTime);
            setEventConfig({
              ...eventConfig,
              startTime: parsedStartTime,
              endTime: parseRelativeTime(eventConfig.endTime, parsedStartTime)
            });
            setMessageContent(''); // Clear text content for event messages
          } else {
            // Fallback to text if parsing fails
            setMessageType('text');
            setMessageContent(template.content?.trim());
          }
        } else if (templateMessageType === 'random-text') {
          // Parse random text array
          const textsArray = templateContent;
          if (textsArray && Array.isArray(textsArray)) {
            setMessageType('text');
            setIsRandomTextMode(true);
            setRandomTexts(textsArray);
            setMessageContent(''); // Clear single text content
          } else {
            // Fallback to text if parsing fails
            setMessageType('text');
            setIsRandomTextMode(false);
            setMessageContent(template.content);
          }
        } else if (templateMessageType === 'media') {
          // Parse media message configuration
          const mediaConfig = templateContent;
          if (mediaConfig && mediaConfig.mediaFiles && Array.isArray(mediaConfig.mediaFiles)) {
            setMessageType('media');
            setMessageMedia(mediaConfig.mediaFiles);
            setMessageContent(''); // Clear text content for media messages
          } else {
            // Fallback to text if parsing fails
            setMessageType('text');
            setIsRandomTextMode(false);
            setMessageContent(template.content);
          }
        } else {
          // Text message
          setMessageType('text');
          setIsRandomTextMode(false);
          setMessageContent(template.content);
        }

        if (template.media) {
          setMessageMedia([template.media]);
        }
      }
    } else {
      setMessageType('text');
      setMessageContent('');
      setMessageMedia([]);
      // Reset other states to default when no template selected
      setIsRandomTextMode(false);
      setRandomTexts([]);
      setListConfig({
        buttonText: '',
        description: '',
        title: '',
        footer: '',
        sections: []
      });
      setEventConfig({
        name: '',
        startTime: '',
        endTime: '',
        location: {},
        description: ''
      });
    }
  }, [messageTemplates, setMessageContent, setMessageType, setListConfig, setEventConfig, setIsRandomTextMode, setRandomTexts, setStartTimeMode, setEndTimeMode, setStartTimeRelative, setEndTimeRelative, setMessageMedia]);

  return {
    messageTemplates,
    selectedTemplate,
    loadTemplates,
    handleTemplateSelect,
    setSelectedTemplate
  };
};
