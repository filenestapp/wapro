package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/datatypes"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

const maxCloudContactPhoneLength = 191

var (
	ErrCloudContactNotFound = errors.New("error.contacts.notFound")
)

type CloudContactDTO struct {
	ID          string         `json:"id"`
	ContactInfo map[string]any `json:"contactInfo"`
	CustomData  map[string]any `json:"customData"`
	IsActive    bool           `json:"isActive"`
	UpdatedAt   time.Time      `json:"updatedAt"`
	Version     uint           `json:"version"`
	Deleted     bool           `json:"deleted"`
	Source      string         `json:"source"`
}

type CloudContactUpsert = CloudContactDTO

type CloudContactSyncResult struct {
	Synced    []CloudContactDTO `json:"synced"`
	Conflicts []CloudContactDTO `json:"conflicts"`
}

type CloudContactService interface {
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudContactDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudContactUpsert) (CloudContactSyncResult, error)

	// CRUD operations for contact management (using tenant)
	ListContacts(ctx context.Context, tenant *models.Tenant, filter ContactFilter) ([]models.CloudContact, error)
	GetContact(ctx context.Context, tenant *models.Tenant, externalID string) (*models.CloudContact, error)
	CreateContact(ctx context.Context, tenant *models.Tenant, input CreateContactInput) (*models.CloudContact, error)
	UpdateContact(ctx context.Context, tenant *models.Tenant, externalID string, input UpdateContactInput) (*models.CloudContact, error)
	DeleteContact(ctx context.Context, tenant *models.Tenant, externalID string) error

	// CRUD operations for contact management (using user - optimized)
	ListContactsByUser(ctx context.Context, user *models.User, filter ContactFilter) ([]models.CloudContact, error)
	GetContactByUser(ctx context.Context, user *models.User, externalID string) (*models.CloudContact, error)
	CreateContactByUser(ctx context.Context, user *models.User, input CreateContactInput) (*models.CloudContact, error)
	UpdateContactByUser(ctx context.Context, user *models.User, externalID string, input UpdateContactInput) (*models.CloudContact, error)
	DeleteContactByUser(ctx context.Context, user *models.User, externalID string) error

	// Sync operations for contact management (using user - optimized)
	PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudContactDTO, error)
	PushByUser(ctx context.Context, user *models.User, inputs []CloudContactUpsert) (CloudContactSyncResult, error)
	FindContactsByPhone(ctx context.Context, tenantID *uint, phone string) ([]models.CloudContact, error)
}

type CreateContactInput struct {
	ExternalID  string
	ContactInfo map[string]any
	CustomData  map[string]any
	IsActive    bool
}

type UpdateContactInput struct {
	ContactInfo map[string]any
	CustomData  map[string]any
	IsActive    *bool
}

type ContactFilter struct {
	Search string
	Limit  int
	Offset int
}

type cloudContactService struct {
	contacts repositories.CloudContactRepository
}

func NewCloudContactService(repo repositories.CloudContactRepository) CloudContactService {
	return &cloudContactService{contacts: repo}
}

func (s *cloudContactService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudContactDTO, error) {
	records, err := s.contacts.ListSince(ctx, tenant.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudContactDTO, 0, len(records))
	for i := range records {
		dto, err := makeContactDTO(&records[i])
		if err != nil {
			return nil, err
		}
		dtos = append(dtos, dto)
	}

	return dtos, nil
}

func (s *cloudContactService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudContactUpsert) (CloudContactSyncResult, error) {
	result := CloudContactSyncResult{}

	for _, input := range inputs {
		contactID := strings.TrimSpace(input.ID)
		if contactID == "" {
			continue
		}

		upsertModel, err := dtoToCloudContactModel(input, tenant.ID, user.ID)
		if err != nil {
			return result, err
		}

		existing, err := s.contacts.FindByExternalID(ctx, tenant.ID, contactID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		if existing == nil || errors.Is(err, gorm.ErrRecordNotFound) {
			if err := s.contacts.Create(ctx, upsertModel); err != nil {
				return result, err
			}
			dto, dtoErr := makeContactDTO(upsertModel)
			if dtoErr != nil {
				return result, dtoErr
			}
			result.Synced = append(result.Synced, dto)
			continue
		}

		// Determine which record is most recent
		if upsertModel.DataUpdatedAt.After(existing.DataUpdatedAt) || upsertModel.Version > existing.Version {
			existing.ContactInfo = upsertModel.ContactInfo
			existing.CustomData = upsertModel.CustomData
			existing.Server = upsertModel.Server
			existing.DisplayName = upsertModel.DisplayName
			existing.Phone = upsertModel.Phone
			existing.IsActive = upsertModel.IsActive
			existing.Version = upsertModel.Version
			existing.DataUpdatedAt = upsertModel.DataUpdatedAt
			existing.Source = defaultSource(upsertModel.Source)
			existing.IsDeleted = upsertModel.IsDeleted
			existing.LegacyPayload = nil

			if err := s.contacts.Update(ctx, existing); err != nil {
				return result, err
			}

			dto, dtoErr := makeContactDTO(existing)
			if dtoErr != nil {
				return result, dtoErr
			}
			result.Synced = append(result.Synced, dto)
			continue
		}

		if upsertModel.DataUpdatedAt.Equal(existing.DataUpdatedAt) && upsertModel.Version == existing.Version {
			dto, dtoErr := makeContactDTO(existing)
			if dtoErr != nil {
				return result, dtoErr
			}
			result.Synced = append(result.Synced, dto)
		} else {
			dto, dtoErr := makeContactDTO(existing)
			if dtoErr != nil {
				return result, dtoErr
			}
			result.Conflicts = append(result.Conflicts, dto)
		}
	}

	return result, nil
}

func dtoToCloudContactModel(dto CloudContactDTO, tenantID, userID uint) (*models.CloudContact, error) {
	if strings.TrimSpace(dto.ID) == "" {
		return nil, fmt.Errorf("contact id is required")
	}

	contactInfoJSON, err := mapToJSON(dto.ContactInfo)
	if err != nil {
		return nil, fmt.Errorf("invalid contactInfo: %w", err)
	}

	customDataJSON, err := mapToJSON(dto.CustomData)
	if err != nil {
		return nil, fmt.Errorf("invalid customData: %w", err)
	}

	updatedAt := dto.UpdatedAt
	if updatedAt.IsZero() {
		updatedAt = time.Now().UTC()
	} else {
		updatedAt = updatedAt.UTC()
	}

	version := dto.Version
	if version == 0 {
		version = 1
	}

	server, displayName, phone := extractContactIndexedFields(dto.ContactInfo)

	return &models.CloudContact{
		TenantID:          tenantID,
		UserID:            userID,
		ContactExternalID: strings.TrimSpace(dto.ID),
		ContactInfo:       contactInfoJSON,
		CustomData:        customDataJSON,
		Server:            server,
		DisplayName:       displayName,
		Phone:             phone,
		IsActive:          dto.IsActive,
		Version:           version,
		DataUpdatedAt:     updatedAt,
		Source:            defaultSource(dto.Source),
		IsDeleted:         dto.Deleted,
	}, nil
}

func makeContactDTO(record *models.CloudContact) (CloudContactDTO, error) {
	contactInfo, err := jsonToMap(record.ContactInfo)
	if err != nil {
		return CloudContactDTO{}, err
	}
	customData, err := jsonToMap(record.CustomData)
	if err != nil {
		return CloudContactDTO{}, err
	}

	return CloudContactDTO{
		ID:          record.ContactExternalID,
		ContactInfo: contactInfo,
		CustomData:  customData,
		IsActive:    record.IsActive,
		UpdatedAt:   record.DataUpdatedAt,
		Version:     record.Version,
		Deleted:     record.IsDeleted,
		Source:      record.Source,
	}, nil
}

func mapToJSON(data map[string]any) (datatypes.JSON, error) {
	if len(data) == 0 {
		return datatypes.JSON([]byte("{}")), nil
	}
	raw, err := json.Marshal(data)
	if err != nil {
		return nil, err
	}
	return datatypes.JSON(raw), nil
}

func jsonToMap(data datatypes.JSON) (map[string]any, error) {
	if len(data) == 0 {
		return map[string]any{}, nil
	}
	var result map[string]any
	if err := json.Unmarshal(data, &result); err != nil {
		return nil, err
	}
	if result == nil {
		result = map[string]any{}
	}
	return result, nil
}

func extractContactIndexedFields(contactInfo map[string]any) (server string, displayName string, phone string) {
	if contactInfo == nil {
		return "", "", ""
	}

	server = firstStringValue(contactInfo, "server")
	displayName = firstStringValue(contactInfo, "displayName", "formattedName", "name", "pushname", "shortName", "notifyName", "verifiedName")
	phone = firstPhoneValue(contactInfo, "phone", "formattedPhone")
	if phone == "" {
		if phoneNumber, ok := contactInfo["phoneNumber"].(map[string]any); ok {
			phone = firstPhoneValue(phoneNumber, "phoneNumber.user", "phoneNumber._serialized")
		}
	}
	if phone == "" {
		if id, ok := contactInfo["id"].(map[string]any); ok {
			phone = firstPhoneValue(id, "id.user", "id._serialized")
			if server == "" {
				server = firstStringValue(id, "server")
			}
		}
	}
	if server == "" {
		if id, ok := contactInfo["id"].(map[string]any); ok {
			server = firstStringValue(id, "server")
		}
	}

	return strings.TrimSpace(server), strings.TrimSpace(displayName), strings.TrimSpace(phone)
}

func applyContactIndexedFields(contact *models.CloudContact, contactInfo map[string]any) {
	server, displayName, phone := extractContactIndexedFields(contactInfo)
	contact.Server = server
	contact.DisplayName = displayName
	contact.Phone = phone
}

func firstStringValue(data map[string]any, keys ...string) string {
	for _, key := range keys {
		if value, ok := data[key].(string); ok && strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

func firstPhoneValue(data map[string]any, keys ...string) string {
	for _, key := range keys {
		fieldName := key
		valueKey := key
		if dot := strings.LastIndex(key, "."); dot >= 0 {
			valueKey = key[dot+1:]
		}
		if value, ok := data[valueKey].(string); ok {
			phone := normalizePhoneIndexValue(value, fieldName)
			if phone != "" {
				return phone
			}
		}
	}
	return ""
}

func normalizePhoneIndexValue(value string, sourceField string) string {
	phone := strings.TrimSpace(value)
	if phone == "" {
		return ""
	}
	if utf8.RuneCountInString(phone) > maxCloudContactPhoneLength {
		logger.Error("[CloudContact] skipped overlong phone index field", map[string]interface{}{
			"sourceField": sourceField,
			"length":      utf8.RuneCountInString(phone),
			"maxLength":   maxCloudContactPhoneLength,
		})
		return ""
	}
	return phone
}

func defaultSource(source string) string {
	trimmed := strings.TrimSpace(source)
	if trimmed == "" {
		return "client"
	}
	return trimmed
}

// CRUD operations implementation

func (s *cloudContactService) ListContacts(ctx context.Context, tenant *models.Tenant, filter ContactFilter) ([]models.CloudContact, error) {
	// For now, let's use a simple implementation that extends the existing repository methods
	// We'll need to create a ListWithFilter method in the repository or use direct DB access
	// For simplicity, let's use the existing ListSince method with a zero time to get all contacts
	allContacts, err := s.contacts.ListSince(ctx, tenant.ID, time.Time{})
	if err != nil {
		return nil, err
	}

	// Filter out deleted contacts and apply search filter
	var filtered []models.CloudContact
	for _, contact := range allContacts {
		if contact.IsDeleted {
			continue
		}

		if filter.Search != "" {
			// Simple search in external ID and contact info
			searchTerm := strings.ToLower(filter.Search)
			if !strings.Contains(strings.ToLower(contact.ContactExternalID), searchTerm) {
				var contactInfo map[string]any
				if len(contact.ContactInfo) > 0 {
					json.Unmarshal(contact.ContactInfo, &contactInfo)
					found := false
					for _, v := range contactInfo {
						if str, ok := v.(string); ok && strings.Contains(strings.ToLower(str), searchTerm) {
							found = true
							break
						}
					}
					if !found {
						continue
					}
				} else {
					continue
				}
			}
		}

		filtered = append(filtered, contact)
	}

	// Apply pagination
	start := filter.Offset
	if start >= len(filtered) {
		return []models.CloudContact{}, nil
	}

	end := start + filter.Limit
	if filter.Limit <= 0 || end > len(filtered) {
		end = len(filtered)
	}

	return filtered[start:end], nil
}

func (s *cloudContactService) GetContact(ctx context.Context, tenant *models.Tenant, externalID string) (*models.CloudContact, error) {
	contact, err := s.contacts.FindByExternalID(ctx, tenant.ID, externalID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrCloudContactNotFound
		}
		return nil, err
	}
	if contact.IsDeleted {
		return nil, ErrCloudContactNotFound
	}
	return contact, nil
}

func (s *cloudContactService) CreateContact(ctx context.Context, tenant *models.Tenant, input CreateContactInput) (*models.CloudContact, error) {
	// Convert ContactInfo to JSON
	contactInfoJSON, err := mapToJSON(input.ContactInfo)
	if err != nil {
		return nil, err
	}

	// Convert CustomData to JSON
	customDataJSON, err := mapToJSON(input.CustomData)
	if err != nil {
		return nil, err
	}

	server, displayName, phone := extractContactIndexedFields(input.ContactInfo)

	contact := &models.CloudContact{
		TenantID:          tenant.ID,
		ContactExternalID: input.ExternalID,
		ContactInfo:       contactInfoJSON,
		CustomData:        customDataJSON,
		Server:            server,
		DisplayName:       displayName,
		Phone:             phone,
		IsActive:          input.IsActive,
		Version:           1,
		DataUpdatedAt:     time.Now().UTC(),
		Source:            "api",
		IsDeleted:         false,
	}

	if err := s.contacts.Create(ctx, contact); err != nil {
		return nil, err
	}

	return contact, nil
}

func (s *cloudContactService) UpdateContact(ctx context.Context, tenant *models.Tenant, externalID string, input UpdateContactInput) (*models.CloudContact, error) {
	contact, err := s.GetContact(ctx, tenant, externalID)
	if err != nil {
		return nil, err
	}

	// Update ContactInfo if provided
	if input.ContactInfo != nil {
		contactInfoJSON, err := mapToJSON(input.ContactInfo)
		if err != nil {
			return nil, err
		}
		contact.ContactInfo = contactInfoJSON
		applyContactIndexedFields(contact, input.ContactInfo)
	}

	// Update CustomData if provided
	if input.CustomData != nil {
		customDataJSON, err := mapToJSON(input.CustomData)
		if err != nil {
			return nil, err
		}
		contact.CustomData = customDataJSON
	}

	// Update IsActive if provided
	if input.IsActive != nil {
		contact.IsActive = *input.IsActive
	}

	// Update version and timestamp
	contact.Version++
	contact.DataUpdatedAt = time.Now().UTC()

	if err := s.contacts.Update(ctx, contact); err != nil {
		return nil, err
	}

	return contact, nil
}

func (s *cloudContactService) DeleteContact(ctx context.Context, tenant *models.Tenant, externalID string) error {
	contact, err := s.GetContact(ctx, tenant, externalID)
	if err != nil {
		return err
	}

	// Soft delete
	contact.IsDeleted = true
	contact.Version++
	contact.DataUpdatedAt = time.Now().UTC()

	return s.contacts.Update(ctx, contact)
}

// User-based methods (optimized API approach)

func (s *cloudContactService) ListContactsByUser(ctx context.Context, user *models.User, filter ContactFilter) ([]models.CloudContact, error) {
	repoFilter := repositories.ContactFilter{
		Search: filter.Search,
		Limit:  filter.Limit,
		Offset: filter.Offset,
	}
	return s.contacts.ListByUserID(ctx, user.ID, repoFilter)
}

func (s *cloudContactService) GetContactByUser(ctx context.Context, user *models.User, externalID string) (*models.CloudContact, error) {
	contact, err := s.contacts.FindByUserIDAndExternalID(ctx, user.ID, externalID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrCloudContactNotFound
		}
		return nil, err
	}
	return contact, nil
}

func (s *cloudContactService) CreateContactByUser(ctx context.Context, user *models.User, input CreateContactInput) (*models.CloudContact, error) {
	contact := &models.CloudContact{
		TenantID:          user.TenantID,
		UserID:            user.ID,
		ContactExternalID: input.ExternalID,
		IsActive:          input.IsActive,
		Version:           1,
		DataUpdatedAt:     time.Now().UTC(),
		Source:            "extension",
		IsDeleted:         false,
	}

	// Encode ContactInfo as JSON
	if len(input.ContactInfo) > 0 {
		contactInfoJSON, err := json.Marshal(input.ContactInfo)
		if err != nil {
			return nil, err
		}
		contact.ContactInfo = contactInfoJSON
		applyContactIndexedFields(contact, input.ContactInfo)
	} else {
		contact.ContactInfo = nil
	}

	// Encode CustomData as JSON
	if len(input.CustomData) > 0 {
		customDataJSON, err := json.Marshal(input.CustomData)
		if err != nil {
			return nil, err
		}
		contact.CustomData = customDataJSON
	} else {
		contact.CustomData = nil
	}

	if err := s.contacts.Create(ctx, contact); err != nil {
		return nil, err
	}

	return contact, nil
}

func (s *cloudContactService) UpdateContactByUser(ctx context.Context, user *models.User, externalID string, input UpdateContactInput) (*models.CloudContact, error) {
	contact, err := s.GetContactByUser(ctx, user, externalID)
	if err != nil {
		return nil, err
	}

	// Update ContactInfo if provided
	if len(input.ContactInfo) > 0 {
		contactInfoJSON, err := json.Marshal(input.ContactInfo)
		if err != nil {
			return nil, err
		}
		contact.ContactInfo = contactInfoJSON
		applyContactIndexedFields(contact, input.ContactInfo)
	}

	// Update CustomData if provided
	if len(input.CustomData) > 0 {
		customDataJSON, err := json.Marshal(input.CustomData)
		if err != nil {
			return nil, err
		}
		contact.CustomData = customDataJSON
	}

	// Update IsActive if provided
	if input.IsActive != nil {
		contact.IsActive = *input.IsActive
	}

	// Update version and timestamp
	contact.Version++
	contact.DataUpdatedAt = time.Now().UTC()

	if err := s.contacts.Update(ctx, contact); err != nil {
		return nil, err
	}

	return contact, nil
}

func (s *cloudContactService) DeleteContactByUser(ctx context.Context, user *models.User, externalID string) error {
	contact, err := s.GetContactByUser(ctx, user, externalID)
	if err != nil {
		return err
	}

	// Soft delete
	contact.IsDeleted = true
	contact.Version++
	contact.DataUpdatedAt = time.Now().UTC()

	return s.contacts.Update(ctx, contact)
}

// Sync operations implementation (user-based)

func (s *cloudContactService) PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudContactDTO, error) {
	records, err := s.contacts.ListSinceByUserID(ctx, user.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudContactDTO, 0, len(records))
	for i := range records {
		dto, err := makeContactDTO(&records[i])
		if err != nil {
			return nil, err
		}
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudContactService) PushByUser(ctx context.Context, user *models.User, inputs []CloudContactUpsert) (CloudContactSyncResult, error) {
	result := CloudContactSyncResult{
		Synced:    make([]CloudContactDTO, 0),
		Conflicts: make([]CloudContactDTO, 0),
	}

	for _, input := range inputs {
		if strings.TrimSpace(input.ID) == "" {
			continue
		}

		// Find existing contact by user ID and external ID
		existing, err := s.contacts.FindByUserIDAndExternalID(ctx, user.ID, input.ID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		if existing == nil || errors.Is(err, gorm.ErrRecordNotFound) {
			// Create new contact
			if input.Deleted {
				continue // Skip deleted items for new records
			}

			contactInfoJSON, err := json.Marshal(input.ContactInfo)
			if err != nil {
				return result, err
			}

			customDataJSON, err := json.Marshal(input.CustomData)
			if err != nil {
				return result, err
			}

			contact := &models.CloudContact{
				TenantID:          user.TenantID,
				UserID:            user.ID,
				ContactExternalID: input.ID,
				ContactInfo:       datatypes.JSON(contactInfoJSON),
				CustomData:        datatypes.JSON(customDataJSON),
				IsActive:          input.IsActive,
				Version:           input.Version,
				DataUpdatedAt:     input.UpdatedAt,
				Source:            "client",
				IsDeleted:         input.Deleted,
			}
			applyContactIndexedFields(contact, input.ContactInfo)

			if err := s.contacts.Create(ctx, contact); err != nil {
				return result, err
			}

			dto, err := makeContactDTO(contact)
			if err != nil {
				return result, err
			}
			result.Synced = append(result.Synced, dto)
		} else {
			if input.Version == existing.Version {
				// Skip update if versions are the same
				continue
			}

			// Update existing contact
			if input.Version < existing.Version {
				// Conflict: client version is older
				dto, err := makeContactDTO(existing)
				if err != nil {
					return result, err
				}
				result.Conflicts = append(result.Conflicts, dto)
				continue
			}

			contactInfoJSON, err := json.Marshal(input.ContactInfo)
			if err != nil {
				return result, err
			}

			customDataJSON, err := json.Marshal(input.CustomData)
			if err != nil {
				return result, err
			}

			existing.ContactInfo = datatypes.JSON(contactInfoJSON)
			existing.CustomData = datatypes.JSON(customDataJSON)
			applyContactIndexedFields(existing, input.ContactInfo)
			existing.IsActive = input.IsActive
			existing.Version = input.Version
			existing.DataUpdatedAt = input.UpdatedAt
			existing.Source = "client"
			existing.IsDeleted = input.Deleted

			if err := s.contacts.Update(ctx, existing); err != nil {
				return result, err
			}

			dto, err := makeContactDTO(existing)
			if err != nil {
				return result, err
			}
			result.Synced = append(result.Synced, dto)
		}
	}

	return result, nil
}

func (s *cloudContactService) FindContactsByPhone(ctx context.Context, tenantID *uint, phone string) ([]models.CloudContact, error) {
	return s.contacts.FindByPhone(ctx, tenantID, phone)
}
