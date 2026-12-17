import React, { useRef, useState } from 'react';
import { debugLogger } from '../../../utils/debug';
import { RefreshCcw, EyeOff, Cog, ChevronDown, ChevronUp, Loader2, Edit, Check, X, Trash2 } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import { useNotification } from '../../../contexts/NotificationContext';
import whatsappService from '../../../services/whatsapp';

/**
 * LabelManager Component
 * Manages WhatsApp labels with add, edit, and delete functionality
 *
 * @param {Array} whatsappLabels - List of WhatsApp labels
 * @param {string} selectedLabel - Currently selected label for filtering
 * @param {boolean} showLabelManager - Whether to show label management UI
 * @param {boolean} showLabelSection - Whether label section is expanded
 * @param {boolean} loadingLabels - Whether labels are being loaded
 * @param {string} editingLabel - Label currently being edited
 * @param {Object} contactsByServer - Contacts organized by server
 * @param {string} activeTab - Currently active tab
 * @param {Function} onAddLabel - Handler for adding a label
 * @param {Function} onEditLabel - Handler for editing a label
 * @param {Function} onSelectLabel - Handler for selecting a label filter
 * @param {Function} onToggleManager - Handler for toggling label manager
 * @param {Function} onToggleSection - Handler for toggling section
 * @param {Function} onLoadLabels - Handler for reloading labels
 * @param {Function} setEditingLabel - Setter for editing label state
 * @param {Function} setSelectedLabel - Setter for selected label state
 */
const LabelManager = ({
  whatsappLabels,
  selectedLabel,
  showLabelManager,
  showLabelSection,
  loadingLabels,
  editingLabel,
  contactsByServer,
  activeTab,
  onAddLabel,
  onEditLabel,
  onSelectLabel,
  onToggleManager,
  onToggleSection,
  onLoadLabels,
  setEditingLabel,
  setSelectedLabel
}) => {
  const { t } = useTranslation();
  const { showAlert, showConfirm } = useNotification();
  const newLabelInputRef = useRef(null);
  const [editingValues, setEditingValues] = useState({});

  const handleAddLabel = () => {
    const labelName = newLabelInputRef.current?.value?.trim();
    if (labelName) {
      onAddLabel(labelName);
      newLabelInputRef.current.value = '';
    }
  };

  const handleEditLabel = (labelId, labelName) => {
    setEditingLabel(labelId);
    setEditingValues(prev => ({ ...prev, [labelId]: labelName }));
  };

  const handleCancelEdit = (labelId) => {
    setEditingLabel(null);
    setEditingValues(prev => {
      const newState = { ...prev };
      delete newState[labelId];
      return newState;
    });
  };

  const handleSaveEdit = (labelId, newValue, colorHex) => {
    if (newValue && newValue.trim()) {
      onEditLabel(labelId, newValue.trim(), colorHex);
    }
    handleCancelEdit(labelId);
  };

  const handleDeleteLabel = async (labelId) => {
    try {
      // Show confirmation dialog
      const confirmed = await showConfirm({
        title: t('confirmDelete'),
        message: 'Are you sure you want to delete this WhatsApp label? This action cannot be undone.',
        type: 'danger',
        confirmText: t('delete'),
        cancelText: t('cancel')
      });

      if (!confirmed) return;

      const result = await whatsappService.request('DELETE_LABEL', { labelId });

      if (result !== false) {
        await onLoadLabels();

        // Clear selected label if it was deleted
        if (selectedLabel === labelId) {
          setSelectedLabel(null);
        }

        // Clean up editing values
        setEditingValues(prev => {
          const newState = { ...prev };
          delete newState[labelId];
          return newState;
        });
      }
    } catch (error) {
      debugLogger.error('Failed to delete WhatsApp label:', error);
      showAlert({ title: t('error'), message: t('failedToDeleteLabel'), type: 'error' });
    }
  };

  return (
    <div className="mb-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <button
          onClick={onToggleSection}
          className="flex items-center space-x-2 hover:bg-gray-50 dark:hover:bg-gray-800 p-2 rounded-lg transition-colors flex-1"
        >
          <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">
            {t('whatsappLabels')} <span className="text-gray-500">({whatsappLabels.length})</span>
          </h3>
          {showLabelSection ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>
        <div className="flex items-center space-x-2">
          <button
            onClick={onLoadLabels}
            disabled={loadingLabels}
            className="text-sm text-wa-green hover:text-wa-green-dark dark:text-[#B9A8FF] p-1 rounded hover:bg-[#F3F0FF] dark:hover:bg-[#7C63F7]/15 disabled:opacity-50 disabled:cursor-not-allowed"
            title={t('refreshWhatsAppLabels')}
          >
            {loadingLabels ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <RefreshCcw size={16} title={t('refreshWhatsAppLabels')} />
            )}
          </button>
          <button
            onClick={onToggleManager}
            className="text-sm text-wa-green hover:text-wa-green-dark dark:text-[#B9A8FF] p-2"
          >
            {showLabelManager ? <EyeOff size={16}/> : <Cog size={16}/>}
          </button>
        </div>
      </div>

      {/* Content */}
      {showLabelSection && (
        <>
          {/* Label Manager */}
          {showLabelManager && (
            <div className="bg-[#FAF9FF] dark:bg-gray-800 border border-[#E8E6F2] dark:border-gray-700 p-4 rounded-lg mb-4">
              <div className="flex items-center space-x-2 mb-3">
                <input
                  type="text"
                  ref={newLabelInputRef}
                  placeholder={t('enterNewLabelName')}
                  className="input-field flex-1"
                  onKeyDown={(e) => e.key === 'Enter' && handleAddLabel()}
                />
                <button
                  onClick={handleAddLabel}
                  className="btn-primary"
                >
                  {t('addLabel')}
                </button>
              </div>

              {whatsappLabels.length > 0 && (
                <>
                  <p className="text-sm text-[#46435C] dark:text-[#B9A8FF] mb-3">Existing WhatsApp Labels:</p>
                  <div className="space-y-2">
                    {whatsappLabels.map((label) => (
                      <div key={label.id} className="flex items-center justify-between bg-white dark:bg-gray-700 rounded-lg px-3 py-2">
                        <div className="flex items-center space-x-2">
                          {label.colorHex && (
                            <div
                              className="w-4 h-4 rounded-full"
                              style={{ backgroundColor: label.colorHex }}
                            />
                          )}
                          {editingLabel === label.id ? (
                            <input
                              type="text"
                              value={editingValues[label.id] || label.name}
                              onChange={(e) => setEditingValues(prev => ({ ...prev, [label.id]: e.target.value }))}
                              className="input-field text-sm"
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  handleSaveEdit(label.id, e.target.value, label.colorHex);
                                }
                              }}
                              autoFocus
                            />
                          ) : (
                            <span className="text-sm text-gray-700 dark:text-gray-300">{label.name}</span>
                          )}
                        </div>
                        <div className="flex items-center space-x-1">
                          {editingLabel === label.id ? (
                            <>
                              <button
                                onClick={() => handleSaveEdit(label.id, editingValues[label.id], label.colorHex)}
                                className="text-xs text-wa-green hover:text-wa-green-dark dark:text-[#B9A8FF]"
                                title="Save"
                              >
                                <Check size={16} />
                              </button>
                              <button
                                onClick={() => handleCancelEdit(label.id)}
                                className="text-xs text-gray-600 hover:text-gray-700"
                                title="Cancel"
                              >
                                <X size={16} />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                onClick={() => handleEditLabel(label.id, label.name)}
                                className="text-xs text-wa-green hover:text-wa-green-dark dark:text-[#B9A8FF]"
                                title="Edit"
                              >
                                <Edit size={16} />
                              </button>
                              <button
                                onClick={() => handleDeleteLabel(label)}
                                className="text-xs text-red-600 hover:text-red-700"
                                title="Delete"
                              >
                                <Trash2 size={16} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Label Filter */}
          {whatsappLabels.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-3">
              <button
                onClick={() => onSelectLabel(null)}
                className={`px-3 py-1 rounded-full text-sm font-medium transition-colors ${
                  selectedLabel === null
                    ? 'bg-[#F3F0FF] text-[#5B3BEA] dark:bg-[#7C63F7]/20 dark:text-[#B9A8FF]'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
                }`}
              >
                {t('all')}
              </button>
              {whatsappLabels.map((label) => {
                const contactCount = (contactsByServer[activeTab] || []).filter(contact =>
                  (contact.contactInfo?.labels || []).some(contactLabel => {
                    const labelId = typeof contactLabel === 'object' ? contactLabel.id : contactLabel;
                    return labelId === label.id;
                  })
                ).length;

                return (
                  <button
                    key={label.id}
                    onClick={() => onSelectLabel(selectedLabel === label.id ? null : label.id)}
                    className={`px-3 py-1 rounded-full text-gray-700 dark:text-white text-sm font-medium transition-colors ${
                      selectedLabel === label.id
                        ? 'shadow-md dark:bg-wa-green dark:border-wa-green'
                        : 'bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600'
                    }`}
                    style={{
                        backgroundColor: selectedLabel === label.id
                          ? (label.colorHex || '#5B3BEA')
                          : (label.colorHex ? `${label.colorHex}33` : '#f3f4f6'),
                        borderColor: selectedLabel === label.id
                          ? (label.colorHex || '#5B3BEA')
                          : (label.colorHex || '#d1d5db'),
                        color: selectedLabel === label.id
                          ? 'white'
                          : ''
                      }}
                      onMouseEnter={(e) => {
                        if (selectedLabel !== label.id && label.colorHex) {
                          e.target.style.backgroundColor = `${label.colorHex}40`;
                          // e.target.style.color = '#111827';
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (selectedLabel !== label.id && label.colorHex) {
                          e.target.style.backgroundColor = `${label.colorHex}20`;
                          // e.target.style.color = tagColor || '#4b5563';
                        }
                      }}
                  >
                    {label.name} ({contactCount})
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      </div>
  );
};

export default LabelManager;
