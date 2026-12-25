import React, { useState, useEffect } from 'react';
import { debugLogger } from '../../../utils/debug';
import { Upload } from 'lucide-react';
import { useTranslation } from '../../../hooks/useTranslation';
import Modal from '../../../components/ui/Modal';
import LanguageSelector from '../../../components/ui/LanguageSelector';
import ActionsSelector from '../../../components/ui/ActionsSelector';
import { changedFields, editContact, editTags } from '../utils/editContact';
import { isOwnContact } from '../../../utils/ownContacts';
import { errorText } from '../../../utils/failureText';

/**
 * ContactModal Component
 * Modal for adding new contacts or editing existing contact custom data
 *
 * @param {Object} contact - Contact object to edit (null for new contact)
 * @param {Array} customTags - Available custom tags
 * @param {Array} whatsappLabels - Available WhatsApp labels
 * @param {Object} contactService - Contact service for API calls
 * @param {Function} showAlert - Alert notification function
 * @param {Function} onClose - Handler for closing modal
 * @param {Function} onSave - Handler for save success
 * @param {Function} onAssignLabels - Handler for assigning WhatsApp labels
 * @param {Function} onAddTag - Handler for adding new custom tag to global list
 */
const ContactModal = ({
  contact,
  customTags,
  whatsappLabels,
  contactService,
  showAlert,
  onClose,
  onSave,
  onAssignLabels,
  onAddTag
}) => {
  const { t } = useTranslation();

  const [formData, setFormData] = useState({
    // For new contacts (manual creation)
    name: contact ? '' : '',
    phone: contact ? '' : '',
    // For editing - customData fields
    email: contact?.customData?.email || '',
    linkId: contact?.customData?.linkId || '',
    customTags: contact?.customData?.customTags ? contact.customData.customTags.join(', ') : '',
    notes: contact?.customData?.notes || '',
    language: contact?.customData?.language || '',
    functions: contact?.customData?.functions || [],
    birthday: contact?.customData?.birthday || ''
  });

  const [selectedWhatsappLabels, setSelectedWhatsappLabels] = useState([]);
  const [saving, setSaving] = useState(false);
  const [newTagInput, setNewTagInput] = useState('');

  const isNewContact = !contact;
  const isWhatsAppContact = contact && contact.contactInfo;

  // Handle adding a new custom tag
  const handleAddNewTag = async () => {
    const trimmedTag = newTagInput.trim();

    if (!trimmedTag) {
      showAlert({
        title: t('error'),
        message: t('tagNameCannotBeEmpty'),
        type: 'error'
      });
      return;
    }

    // Check if tag already exists in available customTags
    if (customTags.includes(trimmedTag)) {
      showAlert({
        title: t('error'),
        message: t('tagAlreadyExists'),
        type: 'error'
      });
      return;
    }

    // Check if tag is already selected in current contact
    const currentTags = formData.customTags.split(',').map(t => t.trim()).filter(Boolean);
    if (currentTags.includes(trimmedTag)) {
      showAlert({
        title: t('error'),
        message: t('tagAlreadySelected'),
        type: 'error'
      });
      return;
    }

    try {
      // Add the new tag to current selection (for immediate UI feedback)
      setFormData(prev => ({
        ...prev,
        customTags: [...currentTags, trimmedTag].join(', ')
      }));

      // Notify parent to persist and update global tag list
      // onAddTag will handle database persistence via customTagService
      if (onAddTag) {
        await onAddTag(trimmedTag);
      }

      // Clear the input
      setNewTagInput('');

      // Show success message
      showAlert({
        title: t('success'),
        message: t('tagAddedSuccessfully', { tagName: trimmedTag }),
        type: 'success'
      });
    } catch (error) {
      debugLogger.error('Failed to add tag:', error);
      // Revert form state on error
      setFormData(prev => ({
        ...prev,
        customTags: currentTags.join(', ')
      }));
      showAlert({
        title: t('error'),
        message: errorText(error, t, t('failedToAddTag')),
        type: 'error'
      });
    }
  };

  // Initialize WhatsApp labels when contact changes
  useEffect(() => {
    if (isWhatsAppContact && contact.contactInfo?.labels) {
      setSelectedWhatsappLabels(contact.contactInfo.labels);
    } else {
      setSelectedWhatsappLabels([]);
    }
  }, [contact, isWhatsAppContact]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);

    try {
      if (isNewContact) {
        // Create new Personal contact only
        if (!formData.name.trim() || !formData.phone.trim()) {
          showAlert({
            title: t('error'),
            message: t('nameAndPhoneRequired'),
            type: 'error'
          });
          setSaving(false);
          return;
        }

        // Clean phone number (remove non-digits)
        const cleanPhone = formData.phone.replace(/\D/g, '');

        // Create contact ID: phone@c.us (Personal contacts use c.us server)
        const server = 'c.us';
        const contactId = `${cleanPhone}@${server}`;

        // It can be deleted in the admin portal and still be here, for example because of a new message.
        if (await contactService.get(contactId)) await contactService.refresh(contactId);

        const saved = await contactService.get(contactId);
        if (saved && isOwnContact(saved)) {
          showAlert({
            title: t('error'),
            message: t('contactAlreadyExists'),
            type: 'error'
          });
          setSaving(false);
          return;
        }

        const contactData = {
          id: contactId,
          contactInfo: {
            id: contactId,
            server: server,
            serverName: 'Personal',
            name: formData.name.trim(),
            formattedName: formData.name.trim(),
            phone: cleanPhone,
            isGroup: false,
            isUser: true,
            isMe: false,
            isWAContact: false,
            isMyContact: true,
            isManual: true,
          },
          customData: {
            email: formData.email.trim(),
            linkId: formData.linkId.trim(),
            customTags: formData.customTags.split(',').map(tag => tag.trim()).filter(Boolean),
            notes: formData.notes.trim(),
            language: formData.language,
            functions: formData.functions,
            birthday: formData.birthday || undefined,
            isActive: true,
          }
        };
        await contactService.create(contactData);
      } else {
        // Update existing contact - only customData
        const { customTags: tags, ...changes } = changedFields(contact.customData, {
          email: formData.email.trim(),
          linkId: formData.linkId.trim(),
          customTags: formData.customTags.split(',').map(tag => tag.trim()).filter(Boolean),
          notes: formData.notes.trim(),
          language: formData.language,
          functions: formData.functions,
          birthday: formData.birthday
        });
        if (Object.keys(changes).length > 0) await editContact(contactService, contact, changes);
        if (tags) {
          const opened = contact.customData?.customTags || [];
          await editTags(contactService, contact, stored => [
            ...stored.filter(tag => tags.includes(tag) || !opened.includes(tag)),
            ...tags.filter(tag => !opened.includes(tag)),
          ]);
        }

        // Handle WhatsApp labels assignment for WhatsApp contacts
        if (isWhatsAppContact && onAssignLabels) {
          try {
            // Get current contact labels
            const currentLabels = (contact.contactInfo?.labels || []).map(label =>
              typeof label === 'object' ? label.id : label
            );

            // Determine which labels to add and which to remove
            const labelsToAdd = selectedWhatsappLabels.filter(labelId =>
              !currentLabels.includes(labelId)
            );
            const labelsToRemove = currentLabels.filter(labelId =>
              !selectedWhatsappLabels.includes(labelId)
            );

            // Create label changes array
            const labelChanges = [
              ...labelsToAdd.map(labelId => ({ labelId, type: 'add' })),
              ...labelsToRemove.map(labelId => ({ labelId, type: 'remove' }))
            ];

            // Only make API call if there are changes to make
            if (labelChanges.length > 0) {
              await onAssignLabels(
                contact.contactInfo.id._serialized || contact.contactInfo.id,
                labelChanges
              );
              debugLogger.log('WhatsApp labels updated successfully:', labelChanges);
            }
          } catch (error) {
            debugLogger.error('Error updating WhatsApp labels:', error);
            // Don't fail the whole operation if labels assignment fails
          }
        }
      }

      onSave();
      onClose();
    } catch (error) {
      debugLogger.error('Failed to save contact:', error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      title={contact ? t('editContact') : t('addPersonalContact')}
      size="lg"
      footer={
        <div className="flex justify-end space-x-3">
          <button
            type="button"
            onClick={onClose}
            className="btn-secondary"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={saving}
            className="btn-primary"
          >
            {saving ? t('loading') : t('save')}
          </button>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {isWhatsAppContact && (
          <div className="bg-blue-50 dark:bg-blue-900/30 p-4 rounded-lg mb-4">
            <h4 className="text-sm font-medium text-blue-900 dark:text-blue-100 mb-2">
              {t('whatsappInformation')}
            </h4>
            <div className="space-y-2 text-sm">
              <div>
                <span className="font-medium text-blue-800 dark:text-blue-200">{t('name')}:</span>
                <span className="ml-2 text-blue-700 dark:text-blue-300">{contact.contactInfo.name}</span>
              </div>
              {/* <div>
                <span className="font-medium text-blue-800 dark:text-blue-200">WhatsApp ID:</span>
                <span className="ml-2 text-blue-700 dark:text-blue-300">{contact.contactInfo.id}</span>
              </div> */}
              <div>
                <span className="font-medium text-blue-800 dark:text-blue-200">{t('notifyName')}:</span>
                <span className="ml-2 text-blue-700 dark:text-blue-300">{contact.contactInfo.notifyName}</span>
              </div>
              <div>
                <span className="font-medium text-blue-800 dark:text-blue-200">{t('pushName')}:</span>
                <span className="ml-2 text-blue-700 dark:text-blue-300">{contact.contactInfo.pushname}</span>
              </div>
              <div>
                <span className="font-medium text-blue-800 dark:text-blue-200">{t('phone')}:</span>
                <span className="ml-2 text-blue-700 dark:text-blue-300">{contact.contactInfo.phone}</span>
              </div>
              <div>
                <span className="font-medium text-blue-800 dark:text-blue-200">{t('type')}:</span>
                <span className="ml-2 text-blue-700 dark:text-blue-300">
                  {contact.contactInfo.isGroup ? t('group') : t('contact')}
                </span>
              </div>
              {contact.contactInfo.serverName && (
                <div>
                  <span className="font-medium text-blue-800 dark:text-blue-200">{t('server')}:</span>
                  <span className="ml-2 text-blue-700 dark:text-blue-300">{contact.contactInfo.serverName}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {isNewContact && (
          <>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('contactName')} *
              </label>
              <input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                className="input-field"
                placeholder={t('enterContactName')}
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                {t('phoneNumber')} *
              </label>
              <input
                type="tel"
                value={formData.phone}
                onChange={(e) => setFormData(prev => ({ ...prev, phone: e.target.value }))}
                className="input-field"
                placeholder={t('enterPhoneNumber')}
                required
              />
            </div>
          </>
        )}

        {/* Email and LinkId in same row */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('email')}
            </label>
            <input
              type="email"
              value={formData.email}
              onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))}
              className="input-field"
              placeholder={t('enterEmail')}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('linkId')}
            </label>
            <input
              type="text"
              value={formData.linkId}
              onChange={(e) => setFormData(prev => ({ ...prev, linkId: e.target.value }))}
              className="input-field"
              placeholder={t('enterLinkId')}
            />
          </div>
        </div>

        {/* Custom Tags - Button Selection Only */}
        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('customTagsLabel')}
          </label>

          {/* Available Tags */}
          {customTags.length > 0 && (
            <div className="mb-3">
              <p className="text-xs text-gray-600 dark:text-gray-400 mb-2">{t('clickToAddRemoveTags')}</p>
              <div className="flex flex-wrap gap-2">
                {customTags.map((tag) => {
                  const isSelected = formData.customTags.split(',').map(t => t.trim()).includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        const currentTags = formData.customTags.split(',').map(t => t.trim()).filter(Boolean);
                        const newTags = isSelected
                          ? currentTags.filter(t => t !== tag)
                          : [...currentTags, tag];
                        setFormData(prev => ({ ...prev, customTags: newTags.join(', ') }));
                      }}
                      className={`px-2 py-1 rounded text-xs font-medium transition-colors ${
                        isSelected
                          ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200'
                          : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Add New Tag */}
          <div className="mb-3">
            <p className="text-xs text-gray-600 dark:text-gray-400 mb-2">{t('orCreateNewTag')}:</p>
            <div className="flex gap-2">
              <input
                type="text"
                value={newTagInput}
                onChange={(e) => setNewTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddNewTag();
                  }
                }}
                className="input-field flex-1"
                placeholder={t('enterNewTagName')}
              />
              <button
                type="button"
                onClick={handleAddNewTag}
                className="btn-primary"
              >
                {t('add')}
              </button>
            </div>
          </div>
        </div>

        {/* WhatsApp Labels - Button Selection Only (for WhatsApp contacts only) */}
        {isWhatsAppContact && (
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('whatsappLabelsAssign')}
            </label>

            {whatsappLabels.length > 0 && (
              <div className="mb-3">
                <p className="text-xs text-gray-600 dark:text-gray-400 mb-2">{t('clickToAssignLabels')}</p>
                <div className="flex flex-wrap gap-2">
                  {whatsappLabels.map((label) => {
                    const isSelected = selectedWhatsappLabels.includes(label.id);
                    return (
                      <button
                        key={label.id}
                        type="button"
                        onClick={() => {
                          setSelectedWhatsappLabels(prev =>
                            isSelected
                              ? prev.filter(id => id !== label.id)
                              : [...prev, label.id]
                          );
                        }}
                        className={`px-2 py-1 rounded text-xs font-medium transition-colors border ${
                          isSelected
                            ? 'text-white border-transparent shadow-sm'
                            : 'text-gray-700 border-gray-300 hover:border-gray-400 hover:bg-gray-50 dark:text-gray-300 dark:border-gray-600 dark:hover:border-gray-500 dark:hover:bg-gray-800'
                        }`}
                        style={{
                          backgroundColor: isSelected ? label.colorHex || '#3b82f6' : 'transparent'
                        }}
                      >
                        {label.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {whatsappLabels.length === 0 && (
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {t('noWhatsAppLabels')}
              </p>
            )}
          </div>
        )}

        {/* Birthday and Language in same row */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('birthday')}
            </label>
            <input
              type="date"
              value={formData.birthday}
              onChange={(e) => setFormData(prev => ({ ...prev, birthday: e.target.value }))}
              className="input-field"
              placeholder={t('selectBirthday')}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('language')}
            </label>
            <LanguageSelector
              value={formData.language}
              onChange={(value) => setFormData(prev => ({ ...prev, language: value }))}
              placeholder={t('selectLanguage')}
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('functions')} ({t('default_display')})
          </label>
          <ActionsSelector
            value={formData.functions}
            onChange={(value) => setFormData(prev => ({ ...prev, functions: value }))}
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            {t('notes')}
          </label>
          <textarea
            value={formData.notes}
            onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
            className="input-field"
            rows="3"
            placeholder={t('enterNotes')}
          />
        </div>
      </form>
    </Modal>
  );
};

export default ContactModal;
