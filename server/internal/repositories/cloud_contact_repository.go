package repositories

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

const maxCloudContactPhoneLength = 191

type ContactFilter struct {
	Search string
	Limit  int
	Offset int
}

type CloudContactRepository interface {
	// Tenant-wide lookup is read-only and used for admin access checks.
	FindByExternalID(ctx context.Context, tenantID uint, externalID string) (*models.CloudContact, error)
	FindByPhone(ctx context.Context, tenantID *uint, phone string) ([]models.CloudContact, error)
	ListByUserID(ctx context.Context, tenantID, userID uint, filter ContactFilter) ([]models.CloudContact, error)
	ListSinceByUserID(ctx context.Context, tenantID, userID uint, since time.Time) ([]models.CloudContact, error)
	FindOwned(ctx context.Context, tenantID, userID uint, externalID string) (*models.CloudContact, error)
	WithOwner(ctx context.Context, tenantID, userID uint, fn func(ContactWriter) error) error
}

// ContactWriter is bound to one owner and one database transaction.
// Find includes exact tombstones so a retry never inserts over a deletion.
type ContactWriter interface {
	// FindExact ignores aliases. Another contact with the ID as an alias has its own content.
	FindExact(externalID string) (*models.CloudContact, error)
	Create(contact *models.CloudContact) error
	Update(contact *models.CloudContact) error
}

type cloudContactRepository struct {
	db *gorm.DB
}

func NewCloudContactRepository(db *gorm.DB) CloudContactRepository {
	return &cloudContactRepository{db: db}
}

func (r *cloudContactRepository) FindByExternalID(ctx context.Context, tenantID uint, externalID string) (*models.CloudContact, error) {
	var contact models.CloudContact
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND contact_external_id = ? AND is_deleted = ?", tenantID, externalID, false).
		First(&contact).Error; err == nil {
		return &contact, nil
	} else if err != gorm.ErrRecordNotFound {
		return nil, err
	}

	return r.findByTenantLookupValue(ctx, tenantID, externalID)
}

type contactWriter struct {
	repo             *cloudContactRepository
	ctx              context.Context
	tenantID, userID uint
}

func (r *cloudContactRepository) WithOwner(ctx context.Context, tenantID, userID uint, fn func(ContactWriter) error) error {
	if tenantID == 0 || userID == 0 {
		return gorm.ErrRecordNotFound
	}
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Serialize competing imports even when the contact has no row to lock yet.
		// The seat must still belong to the workspace when the transaction starts.
		var owner models.User
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").
			Where("tenant_id = ? AND id = ?", tenantID, userID).Take(&owner).Error; err != nil {
			return err
		}
		return fn(&contactWriter{repo: &cloudContactRepository{db: tx}, ctx: ctx, tenantID: tenantID, userID: userID})
	})
}

func (w *contactWriter) FindExact(externalID string) (*models.CloudContact, error) {
	return w.repo.findExact(w.ctx, w.tenantID, w.userID, externalID)
}

func (w *contactWriter) Create(contact *models.CloudContact) error {
	if contact.ID != 0 || contact.TenantID != w.tenantID || contact.UserID != w.userID || strings.TrimSpace(contact.ContactExternalID) == "" {
		return gorm.ErrInvalidData
	}
	if contact.DataUpdatedAt.IsZero() {
		contact.DataUpdatedAt = time.Now().UTC()
	}
	sanitizeCloudContactPhoneForWrite(contact, "create")
	if err := w.repo.db.Create(contact).Error; err != nil {
		return err
	}
	return w.repo.syncContactMappings(w.ctx, contact)
}

func (w *contactWriter) Update(contact *models.CloudContact) error {
	if contact.ID == 0 || contact.TenantID != w.tenantID || contact.UserID != w.userID {
		return gorm.ErrInvalidData
	}
	sanitizeCloudContactPhoneForWrite(contact, "update")
	// Save can fall back to INSERT on zero affected rows. Never replace an unrelated identity.
	result := w.repo.db.Model(contact).
		Where("tenant_id = ? AND user_id = ? AND contact_external_id = ?", w.tenantID, w.userID, contact.ContactExternalID).
		Select("*").Omit("id", "created_at", "tenant_id", "user_id", "contact_external_id").
		Updates(contact)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected > 1 {
		return gorm.ErrRecordNotFound
	}
	if result.RowsAffected == 0 {
		// MySQL also reports this for a contact that already has these values, also in the time of the change.
		saved, err := w.FindExact(contact.ContactExternalID)
		if err != nil {
			return err
		}
		if saved.ID != contact.ID {
			return gorm.ErrRecordNotFound
		}
	}
	return w.repo.syncContactMappings(w.ctx, contact)
}

func (r *cloudContactRepository) ListByUserID(ctx context.Context, tenantID, userID uint, filter ContactFilter) ([]models.CloudContact, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND user_id = ? AND is_deleted = ?", tenantID, userID, false).
		Order("data_updated_at DESC")

	// Apply search filter
	if filter.Search != "" {
		searchTerm := "%" + filter.Search + "%"
		query = query.Where(
			"contact_external_id LIKE ? OR CAST(contact_info AS CHAR) LIKE ?",
			searchTerm, searchTerm,
		)
	}

	// Apply pagination
	if filter.Offset > 0 {
		query = query.Offset(filter.Offset)
	}
	if filter.Limit > 0 {
		query = query.Limit(filter.Limit)
	}

	var contacts []models.CloudContact
	if err := query.Find(&contacts).Error; err != nil {
		return nil, err
	}
	return contacts, nil
}

func (r *cloudContactRepository) findExact(ctx context.Context, tenantID, userID uint, externalID string) (*models.CloudContact, error) {
	var contact models.CloudContact
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND user_id = ? AND contact_external_id = ?", tenantID, userID, strings.TrimSpace(externalID)).
		Take(&contact).Error; err != nil {
		return nil, err
	}
	return &contact, nil
}

func (r *cloudContactRepository) FindOwned(ctx context.Context, tenantID, userID uint, externalID string) (*models.CloudContact, error) {
	exact, err := r.findExact(ctx, tenantID, userID, externalID)
	if err != gorm.ErrRecordNotFound {
		return exact, err
	}

	// An alias is usable only if both the mapping and its target have the same owner.
	var contact models.CloudContact
	err = r.db.WithContext(ctx).Joins("JOIN cloud_contact_mappings m ON m.contact_id = cloud_contacts.id AND m.tenant_id = cloud_contacts.tenant_id AND m.user_id = cloud_contacts.user_id").
		Where("m.tenant_id = ? AND m.user_id = ? AND m.lookup_value = ? AND cloud_contacts.is_deleted = ?", tenantID, userID, strings.TrimSpace(externalID), false).
		Take(&contact).Error
	if err != nil {
		return nil, err
	}
	if !isCloudContactIdentifier(&contact, externalID) {
		return nil, gorm.ErrRecordNotFound
	}
	return &contact, nil
}

func (r *cloudContactRepository) ListSinceByUserID(ctx context.Context, tenantID, userID uint, since time.Time) ([]models.CloudContact, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND user_id = ? AND data_updated_at > ?", tenantID, userID, since).
		Order("data_updated_at ASC")

	var contacts []models.CloudContact
	if err := query.Find(&contacts).Error; err != nil {
		return nil, err
	}
	return contacts, nil
}

func (r *cloudContactRepository) FindByPhone(ctx context.Context, tenantID *uint, phone string) ([]models.CloudContact, error) {
	trimmed := strings.TrimSpace(phone)
	normalized := normalizePhoneLookup(trimmed)
	if trimmed == "" && normalized == "" {
		return []models.CloudContact{}, nil
	}

	query := r.db.WithContext(ctx).Where("is_deleted = ?", false)
	if tenantID != nil {
		query = query.Where("tenant_id = ?", *tenantID)
	}

	candidates := []string{}
	for _, candidate := range []string{trimmed, normalized} {
		if candidate != "" {
			candidates = append(candidates, candidate)
		}
	}

	likeTerm := "%" + normalized + "%"
	if normalized == "" {
		likeTerm = "%" + trimmed + "%"
	}

	var contacts []models.CloudContact
	if err := query.Where(
		"id IN (?) OR phone IN ? OR contact_external_id IN ? OR contact_external_id LIKE ? OR CAST(contact_info AS CHAR) LIKE ?",
		r.db.Model(&models.CloudContactMapping{}).
			Select("contact_id").
			Where("lookup_value IN ?", candidates),
		candidates,
		[]string{normalized + "@c.us", normalized + "@lid", trimmed},
		likeTerm,
		likeTerm,
	).Order("data_updated_at DESC").Find(&contacts).Error; err != nil {
		return nil, err
	}
	return contacts, nil
}

func (r *cloudContactRepository) findByTenantLookupValue(ctx context.Context, tenantID uint, lookupValue string) (*models.CloudContact, error) {
	var mapping models.CloudContactMapping
	if err := r.db.WithContext(ctx).
		Preload("Contact").
		Where("tenant_id = ? AND lookup_value = ?", tenantID, strings.TrimSpace(lookupValue)).
		First(&mapping).Error; err != nil {
		return nil, err
	}
	if mapping.Contact.ID == 0 || mapping.Contact.TenantID != tenantID || mapping.Contact.IsDeleted {
		return nil, gorm.ErrRecordNotFound
	}
	return &mapping.Contact, nil
}

func (r *cloudContactRepository) syncContactMappings(ctx context.Context, contact *models.CloudContact) error {
	if contact == nil || contact.ID == 0 {
		return nil
	}
	db := r.db.WithContext(ctx)
	owned := db.Where("tenant_id = ? AND user_id = ? AND contact_id = ?", contact.TenantID, contact.UserID, contact.ID)
	if contact.IsDeleted {
		return owned.Delete(&models.CloudContactMapping{}).Error
	}
	identifiers := cloudContactMappingIdentifiers(contact)
	if len(identifiers) == 0 {
		return gorm.ErrInvalidData
	}
	if err := owned.Where("lookup_value NOT IN ?", identifiers).Delete(&models.CloudContactMapping{}).Error; err != nil {
		return err
	}

	mappings := make([]models.CloudContactMapping, 0, len(identifiers))
	for _, identifier := range identifiers {
		mappings = append(mappings, models.CloudContactMapping{
			TenantID:          contact.TenantID,
			UserID:            contact.UserID,
			ContactID:         contact.ID,
			LookupValue:       identifier,
			LookupType:        cloudContactMappingLookupType(identifier),
			ContactExternalID: contact.ContactExternalID,
			Phone:             contact.Phone,
		})
	}

	// Keep aliases already owned by a different canonical row. Refresh only
	// our own rows, retaining their IDs across retries.
	if err := db.Model(&models.CloudContactMapping{}).
		Where("tenant_id = ? AND user_id = ? AND contact_id = ?", contact.TenantID, contact.UserID, contact.ID).
		Updates(map[string]any{"phone": contact.Phone, "contact_external_id": contact.ContactExternalID}).Error; err != nil {
		return err
	}
	return db.Clauses(clause.OnConflict{DoNothing: true}).Create(&mappings).Error
}

func cloudContactMappingIdentifiers(contact *models.CloudContact) []string {
	if contact == nil {
		return []string{}
	}
	seen := map[string]bool{}
	identifiers := make([]string, 0, 4)
	add := func(value string) {
		value = strings.TrimSpace(value)
		if value == "" || seen[value] {
			return
		}
		seen[value] = true
		identifiers = append(identifiers, value)
	}

	add(contact.ContactExternalID)
	add(contact.Phone)

	var contactInfo map[string]any
	if len(contact.ContactInfo) > 0 && json.Unmarshal(contact.ContactInfo, &contactInfo) == nil {
		add(sureCloudContactDuplicateID(contact.ContactExternalID, extractCloudContactDuplicateIDs(contactInfo)))
	}

	for _, identifier := range append([]string{}, identifiers...) {
		if normalized := normalizeContactMappingPhoneAlias(identifier); normalized != "" {
			add(normalized)
		}
	}

	return identifiers
}

// isCloudContactIdentifier tells whether a mapping is still right. The contact can have been saved under other rules.
func isCloudContactIdentifier(contact *models.CloudContact, value string) bool {
	return slices.Contains(cloudContactMappingIdentifiers(contact), strings.TrimSpace(value))
}

// sureCloudContactDuplicateID returns the other ID of the person. WhatsApp has one with the phone number (@c.us) and one
// without it (@lid). Any other list is not used.
func sureCloudContactDuplicateID(externalID string, duplicateIDs []string) string {
	other := ""
	for _, id := range duplicateIDs {
		id = strings.TrimSpace(id)
		if id == "" || id == other || id == strings.TrimSpace(externalID) {
			continue
		}
		if other != "" {
			return ""
		}
		other = id
	}
	number, hidden := strings.TrimSpace(externalID), other
	if strings.HasSuffix(number, "@lid") {
		number, hidden = hidden, number
	}
	if !strings.HasSuffix(number, "@c.us") || !strings.HasSuffix(hidden, "@lid") {
		return ""
	}
	return other
}

func extractCloudContactDuplicateIDs(contactInfo map[string]any) []string {
	raw, ok := contactInfo["duplicateIds"]
	if !ok || raw == nil {
		return []string{}
	}
	result := []string{}
	switch values := raw.(type) {
	case []string:
		result = append(result, values...)
	case []any:
		for _, value := range values {
			if text, ok := value.(string); ok {
				result = append(result, text)
			}
		}
	}
	return result
}

func normalizeContactMappingPhoneAlias(identifier string) string {
	identifier = strings.TrimSpace(identifier)
	if identifier == "" {
		return ""
	}
	if strings.Contains(identifier, "@") {
		if !strings.HasSuffix(identifier, "@c.us") {
			return ""
		}
		return normalizePhoneLookup(strings.TrimSuffix(identifier, "@c.us"))
	}
	return normalizePhoneLookup(identifier)
}

func cloudContactMappingLookupType(identifier string) string {
	if strings.Contains(identifier, "@") {
		return "whatsapp_id"
	}
	if normalizePhoneLookup(identifier) == identifier && identifier != "" {
		return "phone"
	}
	return "alias"
}

func normalizePhoneLookup(value string) string {
	var builder strings.Builder
	for _, r := range value {
		if r >= '0' && r <= '9' {
			builder.WriteRune(r)
		}
	}
	return builder.String()
}

func sanitizeCloudContactPhoneForWrite(contact *models.CloudContact, operation string) {
	if contact == nil {
		return
	}

	phone := strings.TrimSpace(contact.Phone)
	if phone == "" {
		contact.Phone = ""
		return
	}
	if utf8.RuneCountInString(phone) <= maxCloudContactPhoneLength {
		contact.Phone = phone
		return
	}

	logger.Error("[CloudContact] skipped overlong phone before database write", map[string]interface{}{
		"operation":         operation,
		"tenantId":          contact.TenantID,
		"userId":            contact.UserID,
		"contactExternalId": contact.ContactExternalID,
		"length":            utf8.RuneCountInString(phone),
		"maxLength":         maxCloudContactPhoneLength,
	})
	contact.Phone = ""
}
