package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"reflect"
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
	// Tenant-wide lookup for the read-only admin chat check.
	GetContact(ctx context.Context, tenant *models.Tenant, externalID string) (*models.CloudContact, error)
	ImportContactsByUser(ctx context.Context, user *models.User, inputs []CreateContactInput) (added, updated int, err error)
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
	AllowRestore bool
	HasActive    bool
	ExternalID   string
	ContactInfo  map[string]any
	CustomData   map[string]any
	IsActive     bool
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

func (s *cloudContactService) ListContactsByUser(ctx context.Context, user *models.User, filter ContactFilter) ([]models.CloudContact, error) {
	repoFilter := repositories.ContactFilter{
		Search: filter.Search,
		Limit:  filter.Limit,
		Offset: filter.Offset,
	}
	return s.contacts.ListByUserID(ctx, user.TenantID, user.ID, repoFilter)
}

func activeContact(c *models.CloudContact, err error) (*models.CloudContact, error) {
	if errors.Is(err, gorm.ErrRecordNotFound) || (err == nil && c.IsDeleted) {
		return nil, ErrCloudContactNotFound
	}
	return c, err
}

func (s *cloudContactService) GetContactByUser(ctx context.Context, user *models.User, externalID string) (*models.CloudContact, error) {
	return activeContact(s.contacts.FindOwned(ctx, user.TenantID, user.ID, externalID))
}

func insertContact(tx repositories.ContactWriter, user *models.User, input CreateContactInput) (*models.CloudContact, error) {
	c, err := dtoToCloudContactModel(CloudContactDTO{
		ID: input.ExternalID, ContactInfo: input.ContactInfo, CustomData: input.CustomData,
		IsActive: input.IsActive, Source: "extension",
	}, user.TenantID, user.ID)
	if err != nil {
		return nil, err
	}
	return c, tx.Create(c)
}

func (s *cloudContactService) CreateContactByUser(ctx context.Context, user *models.User, input CreateContactInput) (*models.CloudContact, error) {
	var c *models.CloudContact
	err := s.contacts.WithOwner(ctx, user.TenantID, user.ID, func(tx repositories.ContactWriter) error {
		var err error
		c, err = tx.Find(input.ExternalID)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			c, err = insertContact(tx, user, input)
			return err
		}
		// A retried POST must not replace an existing contact or advance its version.
		if err != nil || !c.IsDeleted {
			return err
		}
		if !input.AllowRestore {
			return ErrCloudContactNotFound
		}
		c.IsDeleted = false
		c.Source = "extension"
		return updateContact(tx, c, UpdateContactInput{ContactInfo: input.ContactInfo, CustomData: input.CustomData, IsActive: &input.IsActive})
	})
	if err != nil {
		return nil, err
	}
	return c, nil
}

// The legacy importer has no version or explicit restore operation.
func (s *cloudContactService) ImportContactsByUser(ctx context.Context, user *models.User, inputs []CreateContactInput) (int, int, error) {
	added, updated := 0, 0
	err := s.contacts.WithOwner(ctx, user.TenantID, user.ID, func(tx repositories.ContactWriter) error {
		for _, input := range inputs {
			c, err := tx.Find(input.ExternalID)
			switch {
			case errors.Is(err, gorm.ErrRecordNotFound):
				if _, err = insertContact(tx, user, input); err != nil {
					return err
				}
				added++
			case err != nil:
				return err
			case c.IsDeleted:
				continue
			default:
				patch := UpdateContactInput{ContactInfo: input.ContactInfo, CustomData: input.CustomData}
				if input.HasActive {
					patch.IsActive = &input.IsActive
				}
				// A retry carries no version. Compare the supplied fields before writing.
				same, err := matchesContactPatch(c, patch)
				if err != nil {
					return err
				}
				if same {
					updated++
					continue
				}
				if err = updateContact(tx, c, patch); err != nil {
					return err
				}
				updated++
			}
		}
		return nil
	})
	if err != nil {
		return 0, 0, err
	}
	return added, updated, nil
}

func matchesContactPatch(c *models.CloudContact, patch UpdateContactInput) (bool, error) {
	if patch.IsActive != nil && c.IsActive != *patch.IsActive {
		return false, nil
	}
	dto, err := makeContactDTO(c)
	if err != nil {
		return false, err
	}
	contains := func(current, fields map[string]any) bool {
		for k, v := range fields {
			if old, ok := current[k]; !ok || !reflect.DeepEqual(old, v) {
				return false
			}
		}
		return true
	}
	return contains(dto.ContactInfo, patch.ContactInfo) && contains(dto.CustomData, patch.CustomData), nil
}

func mergeContactFields(c *models.CloudContact, info, custom map[string]any) error {
	// A partial import must not erase fields omitted by the client.
	if len(info) > 0 {
		fields, err := jsonToMap(c.ContactInfo)
		if err != nil {
			return err
		}
		maps.Copy(fields, info)
		c.ContactInfo, err = mapToJSON(fields)
		if err != nil {
			return err
		}
		applyContactIndexedFields(c, fields)
	}
	if len(custom) > 0 {
		fields, err := jsonToMap(c.CustomData)
		if err != nil {
			return err
		}
		maps.Copy(fields, custom)
		c.CustomData, err = mapToJSON(fields)
		if err != nil {
			return err
		}
	}
	return nil
}

func updateContact(tx repositories.ContactWriter, c *models.CloudContact, input UpdateContactInput) error {
	if err := mergeContactFields(c, input.ContactInfo, input.CustomData); err != nil {
		return err
	}
	if input.IsActive != nil {
		c.IsActive = *input.IsActive
	}
	c.Version++
	c.DataUpdatedAt = time.Now().UTC()
	return tx.Update(c)
}

func (s *cloudContactService) UpdateContactByUser(ctx context.Context, user *models.User, externalID string, input UpdateContactInput) (*models.CloudContact, error) {
	var c *models.CloudContact
	err := s.contacts.WithOwner(ctx, user.TenantID, user.ID, func(tx repositories.ContactWriter) error {
		var err error
		c, err = activeContact(tx.Find(externalID))
		if err != nil {
			return err
		}
		return updateContact(tx, c, input)
	})
	if err != nil {
		return nil, err
	}
	return c, nil
}

func (s *cloudContactService) DeleteContactByUser(ctx context.Context, user *models.User, externalID string) error {
	return s.contacts.WithOwner(ctx, user.TenantID, user.ID, func(tx repositories.ContactWriter) error {
		c, err := tx.Find(externalID)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrCloudContactNotFound
		}
		if err != nil || c.IsDeleted {
			return err
		}
		c.IsDeleted = true
		return updateContact(tx, c, UpdateContactInput{})
	})
}

func (s *cloudContactService) PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudContactDTO, error) {
	records, err := s.contacts.ListSinceByUserID(ctx, user.TenantID, user.ID, since)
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
	result := CloudContactSyncResult{Synced: []CloudContactDTO{}, Conflicts: []CloudContactDTO{}}
	err := s.contacts.WithOwner(ctx, user.TenantID, user.ID, func(tx repositories.ContactWriter) error {
		for _, input := range inputs {
			if strings.TrimSpace(input.ID) == "" {
				continue
			}
			c, err := tx.Find(input.ID)
			conflict := false
			switch {
			case errors.Is(err, gorm.ErrRecordNotFound):
				if input.Deleted {
					continue
				}
				input.Source = "client"
				c, err = dtoToCloudContactModel(input, user.TenantID, user.ID)
				if err != nil {
					return err
				}
				if err = tx.Create(c); err != nil {
					return err
				}
			case err != nil:
				return err
			case c.IsDeleted:
				// Automatic imports can increment both version and timestamp.
				// Only a deliberate individual add may restore the original row.
				conflict = !input.Deleted
			case input.Version < c.Version:
				conflict = true
			case input.Version == c.Version:
				continue
			default:
				if !input.Deleted {
					if err = mergeContactFields(c, input.ContactInfo, input.CustomData); err != nil {
						return err
					}
				}
				c.IsActive, c.IsDeleted = input.IsActive, input.Deleted
				c.Version, c.Source = input.Version, "client"
				c.DataUpdatedAt = input.UpdatedAt.UTC()
				if c.DataUpdatedAt.IsZero() {
					c.DataUpdatedAt = time.Now().UTC()
				}
				if err = tx.Update(c); err != nil {
					return err
				}
			}
			dto, err := makeContactDTO(c)
			if err != nil {
				return err
			}
			if conflict {
				result.Conflicts = append(result.Conflicts, dto)
			} else {
				result.Synced = append(result.Synced, dto)
			}
		}
		return nil
	})
	if err != nil {
		return CloudContactSyncResult{}, err
	}
	return result, nil
}

func (s *cloudContactService) FindContactsByPhone(ctx context.Context, tenantID *uint, phone string) ([]models.CloudContact, error) {
	return s.contacts.FindByPhone(ctx, tenantID, phone)
}
