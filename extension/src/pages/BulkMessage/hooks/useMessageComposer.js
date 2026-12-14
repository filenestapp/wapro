import { useState, useCallback, useRef } from 'react';
import { debugLogger } from '../../../utils/debug';
import { authService } from '../../../services/authService';
import { apiClient } from '../../../services/apiClient';
import { parseRelativeTime } from '../../../utils/functions';
import { calculateChecksumFromUrl, calculateFileChecksum, readFileAsDataURL } from '../../../utils/common';

const LIBRARY_TYPE_MIME_MAP = {
  image: 'image/*',
  video: 'video/*',
  audio: 'audio/*',
  document: 'application/pdf',
  other: 'application/octet-stream'
};

/**
 * Custom hook for managing message composition
 * Handles message content, type, media, and configuration for different message types
 */
export const useMessageComposer = (showAlert, t) => {
  const [messageContent, setMessageContent] = useState('');
  const [messageType, setMessageType] = useState('text');
  const [messageMedia, setMessageMedia] = useState([]);
  const fileInputRef = useRef(null);

  // Random text mode
  const [isRandomTextMode, setIsRandomTextMode] = useState(false);
  const [randomTexts, setRandomTexts] = useState(['']);
  const [isGeneratingVariations, setIsGeneratingVariations] = useState(false);

  // List message configuration
  const [listConfig, setListConfig] = useState({
    buttonText: '',
    title: '',
    description: '',
    footer: '',
    sections: [{
      title: '',
      rows: [{ title: '', description: '', rowId: '' }]
    }]
  });

  // Event message configuration
  const [eventConfig, setEventConfig] = useState({
    name: '',
    description: '',
    startTime: '',
    endTime: '',
    location: {
      name: '',
      degreesLatitude: '',
      degreesLongitude: ''
    },
    callType: ''
  });

  const [startTimeMode, setStartTimeMode] = useState('absolute');
  const [endTimeMode, setEndTimeMode] = useState('absolute');
  const [startTimeRelative, setStartTimeRelative] = useState({
    base: 'TODAY',
    offset: '0',
    unit: 'H'
  });
  const [endTimeRelative, setEndTimeRelative] = useState({
    base: 'START',
    offset: '1',
    unit: 'H'
  });

  // Event validation state
  const [eventTimeError, setEventTimeError] = useState('');

  // Media preview
  const [showImagePreview, setShowImagePreview] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState('');
  const [previewingMedia, setPreviewingMedia] = useState(null);

  // Message preview
  const [showMessagePreview, setShowMessagePreview] = useState(false);
  const [previewMessage, setPreviewMessage] = useState('');

  // Media upload handler
  const handleMediaUpload = useCallback(async (event) => {
    const input = event.target;
    const files = Array.from(input.files || []);

    for (const file of files) {
      if (!file.type.match(/^(image|video|audio)/) && file.type !== 'application/pdf') {
        showAlert({
          title: t('error'),
          message: t('invalidFileType'),
          type: 'error'
        });
        continue;
      }

      try {
        const [dataUrl, checksum] = await Promise.all([
          readFileAsDataURL(file),
          calculateFileChecksum(file)
        ]);

        setMessageMedia(prev => {
          if (checksum && prev.some(media => media.checksum === checksum)) {
            return prev;
          }

          const newMedia = {
            id: authService.generateUniqueId('media'),
            type: file.type,
            name: file.name,
            data: dataUrl,
            caption: { type: 'single', value: '' },
            checksum
          };
          return [...prev, newMedia];
        });
      } catch (error) {
        debugLogger.error('Failed to read file for upload:', error);
      }
    }

    input.value = '';
  }, [showAlert, t]);

  const addMediaFromLibrary = useCallback(async (libraryMedia) => {
    const mediaArray = Array.isArray(libraryMedia) ? libraryMedia : [libraryMedia];
    if (!mediaArray.length) return;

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
      showAlert({
        title: t('error'),
        message: t('failedToLoadMedia'),
        type: 'error'
      });
      throw new Error('No valid media files loaded from library');
    }

    setMessageMedia(prev => {
      const existingChecksums = new Set(prev.map(item => item.checksum).filter(Boolean));
      const merged = [...prev];

      validMedia.forEach(media => {
        if (media?.checksum && existingChecksums.has(media.checksum)) {
          return;
        }
        merged.push(media);
        if (media?.checksum) {
          existingChecksums.add(media.checksum);
        }
      });

      return merged;
    });
  }, [showAlert, t]);

  const removeMedia = useCallback((mediaId) => {
    setMessageMedia(prev => prev.filter(m => m.id !== mediaId));
  }, []);

  const updateMediaCaption = useCallback((mediaId, caption) => {
    setMessageMedia(prev =>
      prev.map(m => {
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
    );
  }, []);

  // Toggle caption variation mode for a media
  const toggleCaptionVariationMode = useCallback((mediaId) => {
    setMessageMedia(prev =>
      prev.map(m => {
        if (m.id === mediaId) {
          // Handle legacy caption format (string)
          const currentCaption = !m.caption || typeof m.caption === 'string'
            ? m.caption || ''
            : m.caption?.value || '';

          if (m.caption?.type === 'random') {
            // Switching from random to single
            return { ...m, caption: { type: 'single', value: currentCaption } };
          } else {
            // Switching from single to random - start with 3 variations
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
    );
  }, []);

  // Update a specific caption variation
  const updateCaptionVariation = useCallback((mediaId, index, value) => {
    setMessageMedia(prev =>
      prev.map(m => {
        if (m.id === mediaId && m.caption?.type === 'random' && Array.isArray(m.caption.value)) {
          const newVariations = [...m.caption.value];
          newVariations[index] = value;
          return { ...m, caption: { ...m.caption, value: newVariations } };
        }
        return m;
      })
    );
  }, []);

  // Add a caption variation
  const addCaptionVariation = useCallback((mediaId) => {
    setMessageMedia(prev =>
      prev.map(m => {
        if (m.id === mediaId && m.caption?.type === 'random' && Array.isArray(m.caption.value)) {
          return {
            ...m,
            caption: { ...m.caption, value: [...m.caption.value, ''] }
          };
        }
        return m;
      })
    );
  }, []);

  // Remove a caption variation
  const removeCaptionVariation = useCallback((mediaId, index) => {
    setMessageMedia(prev =>
      prev.map(m => {
        if (m.id === mediaId && m.caption?.type === 'random' && Array.isArray(m.caption.value)) {
          const newVariations = m.caption.value.filter((_, i) => i !== index);
          // Keep at least one variation
          if (newVariations.length < 1) {
            return { ...m, caption: { type: 'single', value: '' } };
          }
          return { ...m, caption: { ...m.caption, value: newVariations } };
        }
        return m;
      })
    );
  }, []);

  // Generate AI-powered caption variations
  const handleGenerateCaptionVariations = useCallback(async (mediaId) => {
    const media = messageMedia.find(m => m.id === mediaId);
    if (!media) return;

    // Get base text from existing caption or variations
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
      showAlert({
        title: t('info'),
        message: t('pleaseEnterCaptionFirst'),
        type: 'info'
      });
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
        // Switch to random mode and update with generated variations
        setMessageMedia(prev =>
          prev.map(m => {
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
        );

        showAlert({
          title: t('success'),
          message: t('captionVariationsGenerated'),
          type: 'success'
        });
      } else {
        throw new Error('Invalid response format');
      }
    } catch (error) {
      debugLogger.error('Failed to generate caption variations:', error);
      showAlert({
        title: t('error'),
        message: error.message || t('failedToGenerateVariations') || 'Failed to generate caption variations',
        type: 'error'
      });
    }
  }, [messageMedia, showAlert, t]);

  const openImagePreview = useCallback((mediaOrUrl) => {
    // Support both old URL-only and new media object formats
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
  }, []);

  // List message handlers
  const addListSection = useCallback(() => {
    setListConfig(prev => ({
      ...prev,
      sections: [...prev.sections, {
        title: '',
        rows: [{ title: '', description: '', rowId: '' }]
      }]
    }));
  }, []);

  const removeListSection = useCallback((sectionIndex) => {
    setListConfig(prev => ({
      ...prev,
      sections: prev.sections.filter((_, i) => i !== sectionIndex)
    }));
  }, []);

  const updateListSection = useCallback((sectionIndex, field, value) => {
    setListConfig(prev => ({
      ...prev,
      sections: prev.sections.map((section, i) =>
        i === sectionIndex ? { ...section, [field]: value } : section
      )
    }));
  }, []);

  const addListRow = useCallback((sectionIndex) => {
    setListConfig(prev => ({
      ...prev,
      sections: prev.sections.map((section, i) =>
        i === sectionIndex
          ? { ...section, rows: [...section.rows, { title: '', description: '', rowId: '' }] }
          : section
      )
    }));
  }, []);

  const removeListRow = useCallback((sectionIndex, rowIndex) => {
    setListConfig(prev => ({
      ...prev,
      sections: prev.sections.map((section, i) =>
        i === sectionIndex
          ? { ...section, rows: section.rows.filter((_, j) => j !== rowIndex) }
          : section
      )
    }));
  }, []);

  const updateListRow = useCallback((sectionIndex, rowIndex, field, value) => {
    setListConfig(prev => ({
      ...prev,
      sections: prev.sections.map((section, i) =>
        i === sectionIndex
          ? {
              ...section,
              rows: section.rows.map((row, j) =>
                j === rowIndex ? { ...row, [field]: value } : row
              )
            }
          : section
      )
    }));
  }, []);

  // Simple config update handlers for ListMessageEditor and EventMessageEditor
  const updateListConfig = useCallback((key, value) => {
    setListConfig(prev => ({
      ...prev,
      [key]: value
    }));
  }, []);

  const updateEventConfig = useCallback((key, value) => {
    if (key === 'location' && typeof value === 'object') {
      // Special handling for location object updates
      setEventConfig(prev => ({
        ...prev,
        location: {
          ...(prev.location || {}),
          ...value
        }
      }));
    } else {
      setEventConfig(prev => ({
        ...prev,
        [key]: value
      }));
    }
  }, []);

  // Relative time handlers
  const updateStartTimeRelative = useCallback((key, value) => {
    setStartTimeRelative(prev => ({
      ...prev,
      [key]: value
    }));
  }, []);

  const updateEndTimeRelative = useCallback((key, value) => {
    setEndTimeRelative(prev => ({
      ...prev,
      [key]: value
    }));
  }, []);

  // Event time validation function
  const validateEventTimes = useCallback(() => {
    // Clear any existing error first
    setEventTimeError('');

    // If event config is not set or times are empty, no validation needed
    if (!eventConfig || !eventConfig.startTime || !eventConfig.endTime) {
      return true;
    }

    // If times are empty strings, no validation needed
    if (eventConfig.startTime === '' || eventConfig.endTime === '') {
      return true;
    }

    try {
      // For absolute time mode, validate the date format
      if (startTimeMode === 'absolute') {
        const parsedStartTime = new Date(eventConfig.startTime).getTime();
        if (isNaN(parsedStartTime)) {
          debugLogger.log('Invalid absolute start time format', eventConfig.startTime);
          setEventTimeError('Invalid start time format');
          return false;
        }

        const parsedEndTime = new Date(eventConfig.endTime).getTime();
        if (isNaN(parsedEndTime)) {
          debugLogger.log('Invalid absolute end time format', eventConfig.endTime);
          setEventTimeError('Invalid end time format');
          return false;
        }

        // Validate end time is after start time
        if (parsedEndTime <= parsedStartTime) {
          setEventTimeError('End time must be later than start time');
          return false;
        }
      } else {
        // For relative time mode, validate the relative time format
        const startTimeString = `${startTimeRelative.base}+${startTimeRelative.offset || '0'}${startTimeRelative.unit || 'H'}`;
        const endTimeString = `${endTimeRelative.base}+${endTimeRelative.offset || '0'}${endTimeRelative.unit || 'H'}`;

        const parsedStartTime = parseRelativeTime(startTimeString);
        if (!parsedStartTime) {
          debugLogger.log('Invalid relative start time format', startTimeString);
          setEventTimeError('Invalid relative start time format');
          return false;
        }

        // For end time, use the parsed start time as reference if it's a START-based relative time
        const endTimeReference = endTimeString.includes('START+') ? parsedStartTime : (eventConfig.startTime || startTimeString);
        const parsedEndTime = parseRelativeTime(endTimeString, endTimeReference);
        if (!parsedEndTime) {
          debugLogger.log('Invalid relative end time format', endTimeString, 'reference:', endTimeReference);
          setEventTimeError('Invalid relative end time format');
          return false;
        }

        // Validate end time is after start time
        if (parsedEndTime <= parsedStartTime) {
          setEventTimeError('End time must be later than start time');
          return false;
        }
      }

      return true;
    } catch (error) {
      debugLogger.error('Error validating event times:', error);
      setEventTimeError('Invalid time format');
      return false;
    }
  }, [eventConfig.startTime, eventConfig.endTime, startTimeMode, endTimeMode, startTimeRelative, endTimeRelative]);

  // Random text handlers
  const addRandomText = useCallback(() => {
    setRandomTexts(prev => [...prev, '']);
  }, []);

  const removeRandomText = useCallback((index) => {
    setRandomTexts(prev => prev.filter((_, i) => i !== index));
  }, []);

  const updateRandomText = useCallback((index, value) => {
    setRandomTexts(prev => prev.map((text, i) => i === index ? value : text));
  }, []);

  // Handle random text mode toggle with content copy
  const handleRandomTextModeToggle = useCallback((newValue) => {
    if (newValue && !isRandomTextMode) {
      // Switching to random text mode - copy existing message content and ensure 3 inputs
      setRandomTexts(prev => {
        let newTexts = [];

        if (messageContent && messageContent.trim()) {
          // Copy message content to first input
          newTexts = [messageContent];
        }

        // Ensure we have exactly 3 input boxes
        while (newTexts.length < 3) {
          newTexts.push('');
        }

        return newTexts;
      });
    }
    setIsRandomTextMode(newValue);
  }, [isRandomTextMode, messageContent]);

  const handleGenerateVariations = useCallback(async () => {
    const baseText = randomTexts.find(text => text.trim());

    if (!baseText || !baseText.trim()) {
      showAlert({
        title: t('info'),
        message: t('pleaseEnterTextFirst') || 'Please enter at least one text variation first',
        type: 'info'
      });
      return;
    }

    setIsGeneratingVariations(true);

    try {
      const response = await apiClient.request('/user/ai/generateTextVariations', {
        method: 'POST',
        body: {
          text: baseText.trim(),
          count: 3
        }
      });

      if (response.data && response.data.messages && Array.isArray(response.data.messages)) {
        setRandomTexts(response.data.messages);
        showAlert({
          title: t('success'),
          message: t('variationsGeneratedSuccessfully') || 'Text variations generated successfully',
          type: 'success'
        });
      } else {
        throw new Error('Invalid response format');
      }
    } catch (error) {
      debugLogger.error('Failed to generate variations:', error);
      showAlert({
        title: t('error'),
        message: error.message || t('failedToGenerateVariations') || 'Failed to generate text variations',
        type: 'error'
      });
    } finally {
      setIsGeneratingVariations(false);
    }
  }, [randomTexts, showAlert, t]);

  // Reset message composer
  const resetComposer = useCallback(() => {
    setMessageContent('');
    setMessageType('text');
    setMessageMedia([]);
    setIsRandomTextMode(false);
    setRandomTexts(['']);
    setListConfig({
      buttonText: '',
      title: '',
      description: '',
      footer: '',
      sections: [{
        title: '',
        rows: [{ title: '', description: '', rowId: '' }]
      }]
    });
    setEventConfig({
      name: '',
      description: '',
      startTime: '',
      endTime: '',
      location: {
        name: '',
        degreesLatitude: '',
        degreesLongitude: ''
      },
      callType: ''
    });
    setEventTimeError('');
  }, []);

  return {
    // Message state
    messageContent,
    messageType,
    messageMedia,
    fileInputRef,
    setMessageContent,
    setMessageType,
    setMessageMedia,

    // Random text mode
    isRandomTextMode,
    randomTexts,
    isGeneratingVariations,
    setIsRandomTextMode,
    handleRandomTextModeToggle,
    setRandomTexts,
    addRandomText,
    removeRandomText,
    updateRandomText,
    handleGenerateVariations,

    // List message
    listConfig,
    setListConfig,
    updateListConfig,
    addListSection,
    removeListSection,
    updateListSection,
    addListRow,
    removeListRow,
    updateListRow,

    // Event message
    eventConfig,
    setEventConfig,
    updateEventConfig,
    startTimeMode,
    endTimeMode,
    startTimeRelative,
    endTimeRelative,
    setStartTimeMode,
    setEndTimeMode,
    setStartTimeRelative,
    setEndTimeRelative,
    updateStartTimeRelative,
    updateEndTimeRelative,

    // Event validation
    eventTimeError,
    validateEventTimes,

    // Media handlers
    handleMediaUpload,
    removeMedia,
    updateMediaCaption,
    toggleCaptionVariationMode,
    updateCaptionVariation,
    addCaptionVariation,
    removeCaptionVariation,
    handleGenerateCaptionVariations,
    addMediaFromLibrary,

    // Image preview
    showImagePreview,
    previewImageUrl,
    previewingMedia,
    openImagePreview,
    closeImagePreview,

    // Message preview
    showMessagePreview,
    previewMessage,
    setShowMessagePreview,
    setPreviewMessage,

    // Reset
    resetComposer
  };
};

function getLibraryMimeType(media) {
  if (media?.mimeType) {
    return media.mimeType;
  }
  const normalizedType = typeof media?.type === 'string' ? media.type.toLowerCase() : undefined;
  if (normalizedType && LIBRARY_TYPE_MIME_MAP[normalizedType]) {
    return LIBRARY_TYPE_MIME_MAP[normalizedType];
  }
  return 'application/octet-stream';
}

function getLibraryFileName(media) {
  return media?.name || media?.originalName || 'media-file';
}

async function resolveLibraryMediaData(media) {
  if (!media) return '';
  if (media.data) return media.data;
  if (media.url && (media.url.startsWith('http') || media.url.startsWith('data:'))) {
    return media.url;
  }
  return fetchMediaAsDataUrl(media.url || media.localPath || '');
}


