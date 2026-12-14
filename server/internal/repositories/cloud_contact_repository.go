package repositories

import (
	"context"
	"encoding/json"
	"fmt"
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
	ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudContact, error)
	FindByExternalID(ctx context.Context, tenantID uint, externalID string) (*models.CloudContact, error)
	FindByTenantAndUser(ctx context.Context, tenantID, userID uint) ([]*models.CloudContact, error)
	Create(ctx context.Context, contact *models.CloudContact) error
	Update(ctx context.Context, contact *models.CloudContact) error
	Upsert(ctx context.Context, contact *models.CloudContact) (*models.CloudContact, error)

	// User-based methods (optimized for userID queries)
	ListByUserID(ctx context.Context, userID uint, filter ContactFilter) ([]models.CloudContact, error)
	FindByUserIDAndExternalID(ctx context.Context, userID uint, externalID string) (*models.CloudContact, error)
	ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudContact, error)
	FindByPhone(ctx context.Context, tenantID *uint, phone string) ([]models.CloudContact, error)
}

type cloudContactRepository struct {
	db *gorm.DB
}

func NewCloudContactRepository(db *gorm.DB) CloudContactRepository {
	return &cloudContactRepository{db: db}
}

func (r *cloudContactRepository) ListSince(ctx context.Context, tenantID uint, since time.Time) ([]models.CloudContact, error) {
	query := r.db.WithContext(ctx).
		Where("tenant_id = ? AND data_updated_at > ?", tenantID, since).
		Order("data_updated_at ASC")

	var contacts []models.CloudContact
	if err := query.Find(&contacts).Error; err != nil {
		return nil, err
	}
	return contacts, nil
}

func (r *cloudContactRepository) FindByExternalID(ctx context.Context, tenantID uint, externalID string) (*models.CloudContact, error) {
	var contact models.CloudContact
	if err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND contact_external_id = ?", tenantID, externalID).
		First(&contact).Error; err == nil {
		return &contact, nil
	} else if err != gorm.ErrRecordNotFound {
		return nil, err
	}

	return r.findByTenantLookupValue(ctx, tenantID, externalID)
}

func (r *cloudContactRepository) Create(ctx context.Context, contact *models.CloudContact) error {
	if contact.DataUpdatedAt.IsZero() {
		contact.DataUpdatedAt = time.Now().UTC()
	}
	sanitizeCloudContactPhoneForWrite(contact, "create")
	if err := r.db.WithContext(ctx).Create(contact).Error; err != nil {
		return err
	}
	return r.syncContactMappings(ctx, contact)
}

func (r *cloudContactRepository) Update(ctx context.Context, contact *models.CloudContact) error {
	if contact.DataUpdatedAt.IsZero() {
		contact.DataUpdatedAt = time.Now().UTC()
	}
	sanitizeCloudContactPhoneForWrite(contact, "update")
	if err := r.db.WithContext(ctx).Save(contact).Error; err != nil {
		return err
	}
	return r.syncContactMappings(ctx, contact)
}

func (r *cloudContactRepository) FindByTenantAndUser(ctx context.Context, tenantID, userID uint) ([]*models.CloudContact, error) {
	var contacts []*models.CloudContact
	err := r.db.WithContext(ctx).
		Where("tenant_id = ? AND user_id = ? AND is_deleted = ?", tenantID, userID, false).
		Order("data_updated_at DESC").
		Find(&contacts).Error
	if err != nil {
		return nil, err
	}
	return contacts, nil
}

func (r *cloudContactRepository) Upsert(ctx context.Context, contact *models.CloudContact) (*models.CloudContact, error) {
	if contact.DataUpdatedAt.IsZero() {
		contact.DataUpdatedAt = time.Now().UTC()
	}

	existing, err := r.FindByExternalID(ctx, contact.TenantID, contact.ContactExternalID)
	if err != nil && err != gorm.ErrRecordNotFound {
		return nil, err
	}

	if existing != nil {
		existing.ContactInfo = contact.ContactInfo
		existing.CustomData = contact.CustomData
		existing.Server = contact.Server
		existing.DisplayName = contact.DisplayName
		existing.Phone = contact.Phone
		existing.IsActive = contact.IsActive
		existing.Version = contact.Version
		existing.DataUpdatedAt = contact.DataUpdatedAt
		existing.Source = contact.Source
		existing.IsDeleted = contact.IsDeleted
		existing.LegacyPayload = nil

		if err := r.Update(ctx, existing); err != nil {
			return nil, err
		}
		return existing, nil
	}

	contact.LegacyPayload = nil
	if err := r.Create(ctx, contact); err != nil {
		return nil, err
	}
	return contact, nil
}

func (r *cloudContactRepository) ListByUserID(ctx context.Context, userID uint, filter ContactFilter) ([]models.CloudContact, error) {
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND is_deleted = ?", userID, false).
		Order("data_updated_at DESC")

	// Apply search filter
	if filter.Search != "" {
		searchTerm := "%" + filter.Search + "%"
		query = query.Where(
			"contact_external_id ILIKE ? OR contact_info::text ILIKE ?",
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

func (r *cloudContactRepository) FindByUserIDAndExternalID(ctx context.Context, userID uint, externalID string) (*models.CloudContact, error) {
	var contact models.CloudContact
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND contact_external_id = ? AND is_deleted = ?", userID, externalID, false)

	// Debug logging
	fmt.Printf("DEBUG REPO: Querying contact - UserID: %d, ExternalID: '%s', IsDeleted: false\n", userID, externalID)

	if err := query.First(&contact).Error; err == nil {
		fmt.Printf("DEBUG REPO: Contact found - ID: %d, ExternalID: '%s'\n", contact.ID, contact.ContactExternalID)
		return &contact, nil
	} else if err != gorm.ErrRecordNotFound {
		fmt.Printf("DEBUG REPO: Query failed - Error: %v\n", err)
		return nil, err
	}

	return r.findByUserLookupValue(ctx, userID, externalID)
}

func (r *cloudContactRepository) ListSinceByUserID(ctx context.Context, userID uint, since time.Time) ([]models.CloudContact, error) {
	query := r.db.WithContext(ctx).
		Where("user_id = ? AND data_updated_at > ?", userID, since).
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
	if mapping.Contact.ID == 0 || mapping.Contact.IsDeleted {
		return nil, gorm.ErrRecordNotFound
	}
	return &mapping.Contact, nil
}

func (r *cloudContactRepository) findByUserLookupValue(ctx context.Context, userID uint, lookupValue string) (*models.CloudContact, error) {
	var mapping models.CloudContactMapping
	if err := r.db.WithContext(ctx).
		Preload("Contact").
		Where("user_id = ? AND lookup_value = ?", userID, strings.TrimSpace(lookupValue)).
		First(&mapping).Error; err != nil {
		return nil, err
	}
	if mapping.Contact.ID == 0 || mapping.Contact.IsDeleted {
		return nil, gorm.ErrRecordNotFound
	}
	return &mapping.Contact, nil
}

func (r *cloudContactRepository) syncContactMappings(ctx context.Context, contact *models.CloudContact) error {
	if contact == nil || contact.ID == 0 {
		return nil
	}
	db := r.db.WithContext(ctx)
	if err := db.Where("contact_id = ?", contact.ID).Delete(&models.CloudContactMapping{}).Error; err != nil {
		return err
	}
	if contact.IsDeleted {
		return nil
	}

	identifiers := cloudContactMappingIdentifiers(contact)
	if len(identifiers) == 0 {
		return nil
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

	return db.Clauses(clause.OnConflict{
		Columns: []clause.Column{
			{Name: "tenant_id"},
			{Name: "user_id"},
			{Name: "lookup_value"},
		},
		DoUpdates: clause.AssignmentColumns([]string{
			"contact_id",
			"lookup_type",
			"contact_external_id",
			"phone",
			"updated_at",
		}),
	}).Create(&mappings).Error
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
		for _, value := range extractCloudContactDuplicateIDs(contactInfo) {
			add(value)
		}
	}

	for _, identifier := range append([]string{}, identifiers...) {
		if normalized := normalizeContactMappingPhoneAlias(identifier); normalized != "" {
			add(normalized)
		}
	}

	return identifiers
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
