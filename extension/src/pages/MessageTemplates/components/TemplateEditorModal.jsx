import React, { useMemo } from 'react';
import {
  MessageSquare,
  List,
  Calendar,
  Image,
  Save,
  X,
  Plus,
  Sparkles
} from 'lucide-react';
import Modal from '../../../components/ui/Modal';
import TranslationWidget from '../../../components/ui/TranslationWidget';
import MediaUploader from '../../BulkMessage/components/MediaUploader';
import { authService } from '../../../services/authService';

const TemplateEditorModal = ({
  t,
  isOpen,
  isEditMode,
  onClose,
  onSave,
  formData,
  setFormData,
  categories,
  workflows,
  placeholders,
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
  // Media props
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
}) => {
  const messageType = formData.messageType;

  const categoryOptions = useMemo(
    () => categories.filter(category => category.value !== 'all'),
    [categories]
  );

  const handleRandomToggle = (checked) => {
    setIsRandomTextMode(checked);
    if (checked && randomTexts.length === 0) {
      addRandomText();
    }
  };

  const handleRowTitleChange = (sectionIndex, rowIndex, value) => {
    updateListRow(sectionIndex, rowIndex, 'title', value);
    const currentRow = formData.listConfig.sections?.[sectionIndex]?.rows?.[rowIndex];
    if (currentRow && !currentRow.rowId) {
      updateListRow(sectionIndex, rowIndex, 'rowId', authService.generateUniqueId(`row_${sectionIndex}_${rowIndex}`));
    }
  };

  const renderTextContent = () => (
    <div>
      <div className="flex items-center justify-between mb-3">
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
          {t('templateContent')}
        </label>
        <label className="flex items-center cursor-pointer">
          <span className="text-xs text-gray-600 dark:text-gray-400 mr-2">
            {t('randomTextMode') || 'Random Text Mode'}
          </span>
          <div className="relative">
            <input
              type="checkbox"
              checked={isRandomTextMode}
              onChange={(e) => handleRandomToggle(e.target.checked)}
              className="sr-only"
            />
            <div className={`block w-10 h-6 rounded-full transition-colors ${isRandomTextMode ? 'bg-wa-green' : 'bg-gray-300 dark:bg-gray-600'}`} />
            <div className={`absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform ${isRandomTextMode ? 'translate-x-4' : ''}`} />
          </div>
        </label>
      </div>

      {!isRandomTextMode ? (
        <>
          <div className="mb-3">
            <p className="text-xs text-gray-600 dark:text-gray-400 mb-2">
              {t('clickToInsertPlaceholder') || 'Click to insert placeholders:'}
            </p>
            <div className="flex flex-wrap gap-1">
              {placeholders.map((placeholder) => (
                <button
                  key={placeholder.key}
                  type="button"
                  onClick={() => handlePlaceholderClick(`{${placeholder.key}}`)}
                  className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors border border-gray-300 dark:border-gray-600"
                  title={`${t('insertPlaceholder') || 'Insert'} {${placeholder.key}}`}
                >
                  {`{${placeholder.key}}`}
                </button>
              ))}
            </div>
          </div>

          <textarea
            id="template-content-textarea"
            value={formData.content}
            onChange={(e) => setFormData(prev => ({ ...prev, content: e.target.value }))}
            placeholder={t('templateContentPlaceholder')}
            rows={6}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
          />
          <div className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {t('templateUsageHint')}
          </div>
        </>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-gray-600 dark:text-gray-400">
            {t('randomTextModeHelp') || 'Add multiple text variations. One will be randomly selected when sending to each contact.'}
          </p>

          {randomTexts.map((text, index) => (
            <div key={index} className="flex items-start space-x-2">
              <div className="flex-1">
                <textarea
                  value={text}
                  onChange={(e) => updateRandomText(index, e.target.value)}
                  placeholder={`${t('textVariation') || 'Text variation'} ${index + 1}`}
                  rows={3}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                />
              </div>
              {randomTexts.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeRandomText(index)}
                  className="p-2 text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 transition-colors"
                  title={t('remove') || 'Remove'}
                >
                  <X size={20} />
                </button>
              )}
            </div>
          ))}

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={addRandomText}
              className="inline-flex items-center px-3 py-2 text-sm bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
            >
              <Plus size={16} className="mr-1" />
              {t('addTextVariation') || 'Add More'}
            </button>

            <button
              type="button"
              onClick={handleGenerateVariations}
              disabled={isGeneratingVariations}
              className="inline-flex items-center px-3 py-2 text-sm bg-wa-green text-white rounded-lg hover:bg-wa-green-dark disabled:bg-gray-400 disabled:cursor-not-allowed transition-colors"
            >
              {isGeneratingVariations ? (
                <>
                  <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2" />
                  {t('generating') || 'Generating...'}
                </>
              ) : (
                <>
                  <Sparkles size={16} className="mr-1" />
                  {t('generateVariations') || 'Generate Variations'}
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );

  const renderListContent = () => (
    <div>
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
        {t('listMessageConfig')}
      </label>

      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('buttonText')} *
            </label>
            <input
              type="text"
              value={formData.listConfig.buttonText}
              onChange={(e) => setFormData(prev => ({
                ...prev,
                listConfig: { ...prev.listConfig, buttonText: e.target.value }
              }))}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              placeholder={t('enterButtonText') || 'e.g., View Options'}
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('listTitle')}
            </label>
            <input
              type="text"
              value={formData.listConfig.title}
              onChange={(e) => setFormData(prev => ({
                ...prev,
                listConfig: { ...prev.listConfig, title: e.target.value }
              }))}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              placeholder={t('enterListTitle') || 'e.g., Our Services'}
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('description')} *
          </label>
          <textarea
            value={formData.listConfig.description}
            onChange={(e) => setFormData(prev => ({
              ...prev,
              listConfig: { ...prev.listConfig, description: e.target.value }
            }))}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
            rows="2"
            placeholder={t('enterDescription') || 'e.g., Please select from the options below'}
            required
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('footer')} *
          </label>
          <input
            type="text"
            value={formData.listConfig.footer}
            onChange={(e) => setFormData(prev => ({
              ...prev,
              listConfig: { ...prev.listConfig, footer: e.target.value }
            }))}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
            placeholder={t('enterFooter') || 'e.g., Terms and conditions apply'}
            required
          />
        </div>

        <div>
          <div className="flex justify-between items-center mb-2">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
              {t('listSections')} *
            </label>
            <button
              type="button"
              onClick={addListSection}
              className="px-3 py-1 text-xs border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
            >
              {t('addSection') || '+ Add Section'}
            </button>
          </div>

          <div className="space-y-4">
            {formData.listConfig.sections.map((section, sectionIndex) => (
              <div key={sectionIndex} className="border border-gray-200 dark:border-gray-600 rounded-lg p-4">
                <div className="flex justify-between items-center mb-3">
                  <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    {t('section')} {sectionIndex + 1}
                  </h4>
                  {formData.listConfig.sections.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeListSection(sectionIndex)}
                      className="text-red-600 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                <div className="mb-3">
                  <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
                    {t('sectionTitle')}
                  </label>
                  <input
                    type="text"
                    value={section.title}
                    onChange={(e) => updateListSection(sectionIndex, 'title', e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-sm"
                    placeholder={t('enterSectionTitle') || 'e.g., Products'}
                  />
                </div>

                <div>
                  <div className="flex justify-between items-center mb-2">
                    <label className="block text-xs font-medium text-gray-600 dark:text-gray-400">
                      {t('sectionRows')} *
                    </label>
                    <button
                      type="button"
                      onClick={() => addListRow(sectionIndex)}
                      className="px-2 py-1 text-xs bg-wa-green text-white rounded hover:bg-wa-green-dark transition-colors"
                    >
                      {t('addRow') || '+ Add Row'}
                    </button>
                  </div>

                  <div className="space-y-2">
                    {section.rows.map((row, rowIndex) => (
                      <div key={rowIndex} className="flex gap-2 items-start">
                        <div className="flex-1">
                          <input
                            type="text"
                            value={row.title}
                            onChange={(e) => handleRowTitleChange(sectionIndex, rowIndex, e.target.value)}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-sm"
                            placeholder={t('rowTitle') || 'e.g., Basic Plan'}
                            required
                          />
                        </div>
                        <div className="flex-1">
                          <input
                            type="text"
                            value={row.description}
                            onChange={(e) => updateListRow(sectionIndex, rowIndex, 'description', e.target.value)}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-sm"
                            placeholder={t('rowDescription') || 'e.g., $10/month'}
                          />
                        </div>
                        {section.rows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeListRow(sectionIndex, rowIndex)}
                            className="text-red-600 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300 mt-1"
                          >
                            <X size={14} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  const renderEventContent = () => (
    <div>
      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
        {t('eventMessageConfig') || 'Event Message Configuration'}
      </label>

      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('eventName') || 'Event Name'} *
          </label>
          <input
            type="text"
            value={formData.eventConfig.name}
            onChange={(e) => setFormData(prev => ({
              ...prev,
              eventConfig: { ...prev.eventConfig, name: e.target.value }
            }))}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
            placeholder={t('enterEventName') || 'e.g., Team Meeting'}
            required
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('startTime') || 'Start Time'} *
          </label>

          <div className="flex border-b border-gray-200 dark:border-gray-700 mb-3">
            <button
              type="button"
              className={`px-4 py-2 text-sm font-medium transition-colors ${
                startTimeMode === 'absolute'
                  ? 'text-wa-green border-b-2 border-wa-green dark:text-[#B9A8FF] dark:border-[#7C63F7]'
                  : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
              onClick={() => setStartTimeMode('absolute')}
            >
              {t('absoluteTime') || 'Absolute'}
            </button>
            <button
              type="button"
              className={`px-4 py-2 text-sm font-medium transition-colors ${
                startTimeMode === 'relative'
                  ? 'text-wa-green border-b-2 border-wa-green dark:text-[#B9A8FF] dark:border-[#7C63F7]'
                  : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
              onClick={() => setStartTimeMode('relative')}
            >
              {t('relativeTime') || 'Relative'}
            </button>
          </div>

          {startTimeMode === 'absolute' ? (
            <input
              type="datetime-local"
              value={formData.eventConfig.startTime}
              onChange={(e) => setFormData(prev => ({
                ...prev,
                eventConfig: { ...prev.eventConfig, startTime: e.target.value }
              }))}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              required
            />
          ) : (
            <div className="flex space-x-2">
              <select
                value={startTimeRelative.base}
                onChange={(e) => setStartTimeRelative(prev => ({ ...prev, base: e.target.value }))}
                className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              >
                <option value="TODAY">{t('today')}</option>
                <option value="NOW">{t('now')}</option>
              </select>
              <span className="flex items-center self-center dark:text-gray-100">+</span>
              <input
                type="number"
                value={startTimeRelative.offset}
                onChange={(e) => setStartTimeRelative(prev => ({ ...prev, offset: e.target.value }))}
                className="w-24 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                placeholder="+3"
              />
              <select
                value={startTimeRelative.unit}
                onChange={(e) => setStartTimeRelative(prev => ({ ...prev, unit: e.target.value }))}
                className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              >
                <option value="D">{t('days') || 'Days'}</option>
                <option value="H">{t('hours') || 'Hours'}</option>
                <option value="M">{t('minutes') || 'Minutes'}</option>
              </select>
            </div>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('description') || 'Description'} *
          </label>
          <textarea
            value={formData.eventConfig.description}
            onChange={(e) => setFormData(prev => ({
              ...prev,
              eventConfig: { ...prev.eventConfig, description: e.target.value }
            }))}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
            rows="3"
            placeholder={t('enterEventDescription') || 'e.g., Monthly team sync to discuss progress'}
            required
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('endTime') || 'End Time'} ({t('optional') || 'Optional'})
          </label>

          <div className="flex border-b border-gray-200 dark:border-gray-700 mb-3">
            <button
              type="button"
              className={`px-4 py-2 text-sm font-medium transition-colors ${
                endTimeMode === 'absolute'
                  ? 'text-wa-green border-b-2 border-wa-green dark:text-[#B9A8FF] dark:border-[#7C63F7]'
                  : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
              onClick={() => setEndTimeMode('absolute')}
            >
              {t('absoluteTime') || 'Absolute'}
            </button>
            <button
              type="button"
              className={`px-4 py-2 text-sm font-medium transition-colors ${
                endTimeMode === 'relative'
                  ? 'text-wa-green border-b-2 border-wa-green dark:text-[#B9A8FF] dark:border-[#7C63F7]'
                  : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
              onClick={() => setEndTimeMode('relative')}
            >
              {t('relativeTime') || 'Relative'}
            </button>
          </div>

          {endTimeMode === 'absolute' ? (
            <input
              type="datetime-local"
              value={formData.eventConfig.endTime}
              onChange={(e) => setFormData(prev => ({
                ...prev,
                eventConfig: { ...prev.eventConfig, endTime: e.target.value }
              }))}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
            />
          ) : (
            <div className="flex space-x-2">
              <select
                value={endTimeRelative.base}
                onChange={(e) => setEndTimeRelative(prev => ({ ...prev, base: e.target.value }))}
                className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              >
                <option value="TODAY">{t('today') || 'Today'}</option>
                <option value="NOW">{t('now') || 'Now'}</option>
                <option value="START">{t('relativeToStart') || 'Start Time'}</option>
              </select>
              <span className="flex items-center self-center dark:text-gray-100">+</span>
              <input
                type="number"
                value={endTimeRelative.offset}
                onChange={(e) => setEndTimeRelative(prev => ({ ...prev, offset: e.target.value }))}
                className="w-24 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
                placeholder="+3"
              />
              <select
                value={endTimeRelative.unit}
                onChange={(e) => setEndTimeRelative(prev => ({ ...prev, unit: e.target.value }))}
                className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              >
                <option value="D">{t('days') || 'Days'}</option>
                <option value="H">{t('hours') || 'Hours'}</option>
                <option value="M">{t('minutes') || 'Minutes'}</option>
              </select>
            </div>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('location') || 'Location'} ({t('optional') || 'Optional'})
          </label>
          <input
            type="text"
            value={formData.eventConfig.location.name}
            onChange={(e) => setFormData(prev => ({
              ...prev,
              eventConfig: {
                ...prev.eventConfig,
                location: { ...prev.eventConfig.location, name: e.target.value }
              }
            }))}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 mb-3"
            placeholder={t('locationName') || 'e.g., Conference Room A'}
          />
          <div className="grid grid-cols-2 gap-3">
            <input
              type="number"
              step="any"
              value={formData.eventConfig.location.degreesLatitude}
              onChange={(e) => setFormData(prev => ({
                ...prev,
                eventConfig: {
                  ...prev.eventConfig,
                  location: { ...prev.eventConfig.location, degreesLatitude: e.target.value }
                }
              }))}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              placeholder={t('latitude') || 'Latitude'}
            />
            <input
              type="number"
              step="any"
              value={formData.eventConfig.location.degreesLongitude}
              onChange={(e) => setFormData(prev => ({
                ...prev,
                eventConfig: {
                  ...prev.eventConfig,
                  location: { ...prev.eventConfig.location, degreesLongitude: e.target.value }
                }
              }))}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              placeholder={t('longitude') || 'Longitude'}
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('callType') || 'Call Type'} ({t('optional') || 'Optional'})
          </label>
          <div className="flex space-x-4">
            {[{ value: '', label: t('none') || 'None' }, { value: 'voice', label: t('voiceCall') || 'Voice Call' }, { value: 'video', label: t('videoCall') || 'Video Call' }].map(option => (
              <label key={option.value || 'none'} className="flex items-center">
                <input
                  type="radio"
                  name="callType"
                  value={option.value}
                  checked={formData.eventConfig.callType === option.value}
                  onChange={(e) => setFormData(prev => ({
                    ...prev,
                    eventConfig: { ...prev.eventConfig, callType: e.target.value }
                  }))}
                  className="mr-2"
                />
                <span className="text-sm text-gray-700 dark:text-gray-300">{option.label}</span>
              </label>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  const renderMediaContent = () => (
    <div>
      <MediaUploader
        messageMedia={formData.messageMedia || []}
        onMediaUpload={handleMediaUpload}
        onRemoveMedia={removeMedia}
        onUpdateCaption={updateMediaCaption}
        onPreview={openImagePreview}
        fileInputRef={fileInputRef}
        onLibraryMediaAdd={addMediaFromLibrary}
        onToggleCaptionVariationMode={toggleCaptionVariationMode}
        onUpdateCaptionVariation={updateCaptionVariation}
        onAddCaptionVariation={addCaptionVariation}
        onRemoveCaptionVariation={removeCaptionVariation}
        onGenerateCaptionVariations={handleGenerateCaptionVariations}
      />

      {/* Image Preview Modal */}
      {showImagePreview && previewImageUrl && (
        <div
          className="fixed inset-0 bg-black bg-opacity-75 flex items-center justify-center z-50"
          onClick={closeImagePreview}
        >
          <div className="relative max-w-4xl max-h-4xl p-4 w-full flex flex-col">
            <button
              onClick={closeImagePreview}
              className="absolute top-2 right-2 text-white bg-black bg-opacity-50 rounded-full p-2 hover:bg-opacity-75 transition-opacity"
            >
              <X size={24} />
            </button>
            <img
              src={previewImageUrl}
              alt={t('preview')}
              className="max-w-full max-h-[80vh] object-contain rounded-lg"
              onClick={(e) => e.stopPropagation()}
            />
            {previewingMedia && previewingMedia.name && (
              <p className="text-white text-center mt-2 text-sm">{previewingMedia.name}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEditMode ? t('editTemplate') : t('createTemplate')}
      size="md"
      footer={(
        <div className="flex items-center justify-end space-x-3">
          <button
            onClick={onClose}
            className="px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors"
          >
            {t('cancel')}
          </button>
          <button
            onClick={onSave}
            className="btn-primary flex items-center"
          >
            <Save size={16} className="mr-2" />
            {t('save')}
          </button>
        </div>
      )}
    >
      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('templateName')}
          </label>
          <input
            type="text"
            value={formData.name}
            onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
            placeholder={t('templateNamePlaceholder')}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('templateCategory')}
          </label>
          <select
            value={formData.category}
            onChange={(e) => setFormData(prev => ({ ...prev, category: e.target.value }))}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
          >
            {categoryOptions.map(category => (
              <option key={category.value} value={category.value}>
                {category.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('messageType')}
          </label>
          <div className="flex space-x-4">
            <label className="flex items-center">
              <input
                type="radio"
                name="messageType"
                value="text"
                checked={messageType === 'text'}
                onChange={(e) => setFormData(prev => ({ ...prev, messageType: e.target.value }))}
                className="mr-2"
              />
              <MessageSquare size={16} className="mr-1 text-wa-green dark:text-[#B9A8FF]" />
              <span className="dark:text-gray-100">{t('textMessage') || 'Text Message'}</span>
            </label>
            <label className="flex items-center">
              <input
                type="radio"
                name="messageType"
                value="list"
                checked={messageType === 'list'}
                onChange={(e) => setFormData(prev => ({ ...prev, messageType: e.target.value }))}
                className="mr-2"
              />
              <List size={16} className="mr-1 text-wa-green dark:text-[#B9A8FF]" />
              <span className="dark:text-gray-100">{t('listMessage') || 'List Message'}</span>
            </label>
            <label className="flex items-center">
              <input
                type="radio"
                name="messageType"
                value="event"
                checked={messageType === 'event'}
                onChange={(e) => setFormData(prev => ({ ...prev, messageType: e.target.value }))}
                className="mr-2"
              />
              <Calendar size={16} className="mr-1 text-wa-green dark:text-[#B9A8FF]" />
              <span className="dark:text-gray-100">{t('eventMessage') || 'Event Message'}</span>
            </label>
            <label className="flex items-center">
              <input
                type="radio"
                name="messageType"
                value="media"
                checked={messageType === 'media'}
                onChange={(e) => setFormData(prev => ({ ...prev, messageType: e.target.value }))}
                className="mr-2"
              />
              <Image size={16} className="mr-1 text-wa-green dark:text-[#B9A8FF]" />
              <span className="dark:text-gray-100">{t('mediaMessage') || 'Media Message'}</span>
            </label>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            {t('templateWorkflow')} ({t('optional')})
          </label>
          <select
            value={formData.workflowId}
            onChange={(e) => setFormData(prev => ({ ...prev, workflowId: e.target.value }))}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-wa-green focus:border-transparent bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
          >
            <option value="">{t('templateSelectWorkflow')}</option>
            {workflows.map(workflow => (
              <option key={workflow.id} value={workflow.id}>
                {workflow.name}
              </option>
            ))}
          </select>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {t('templateWorkflowHelp')}
          </p>
        </div>

        {messageType === 'text' && renderTextContent()}
        {messageType === 'list' && renderListContent()}
        {messageType === 'event' && renderEventContent()}
        {messageType === 'media' && renderMediaContent()}

        <div className="mt-3 p-3 bg-gray-50 dark:bg-gray-700 rounded-lg border border-gray-200 dark:border-gray-600">
          <TranslationWidget
            sourceText={formData.content}
            onTranslationComplete={(translatedText) => setFormData(prev => ({ ...prev, content: translatedText }))}
            className="w-full"
          />
        </div>

        <div className="bg-[#F3F0FF] dark:bg-[#7C63F7]/15 border border-[#E8E6F2] dark:border-[#7C63F7]/30 rounded-xl p-3">
          <h4 className="text-sm font-medium text-[#16132B] dark:text-[#B9A8FF] mb-2">
            {t('templateVariables')}
          </h4>
          <p className="text-xs text-[#46435C] dark:text-gray-300">
            {t('templateVariablesHelp')}
          </p>
        </div>
      </div>
    </Modal>
  );
};

export default TemplateEditorModal;
