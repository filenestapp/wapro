package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"reflect"
	"slices"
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
	ListContactsByUser(ctx context.Context, user *models.User, filter ContactFilter) ([]models.CloudContact, error)
	GetContactByUser(ctx context.Context, user *models.User, externalID string) (*models.CloudContact, error)
	CreateContactByUser(ctx context.Context, user *models.User, input CreateContactInput) (*models.CloudContact, error)
	// The second result tells whether the contact was deleted and is back because of this edit.
	UpdateContactByUser(ctx context.Context, user *models.User, externalID string, input UpdateContactInput) (*models.CloudContact, bool, error)
	DeleteContactByUser(ctx context.Context, user *models.User, externalID string) error

	// Sync operations for contact management (using user - optimized)
	PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudContactDTO, error)
	PushByUser(ctx context.Context, user *models.User, inputs []CloudContactUpsert) (CloudContactSyncResult, error)
	FindContactsByPhone(ctx context.Context, tenantID *uint, phone string) ([]models.CloudContact, error)
}

type CreateContactInput struct {
	AllowRestore bool
	ExternalID   string
	ContactInfo  map[string]any
	CustomData   map[string]any
	IsActive     bool
}

type UpdateContactInput struct {
	ContactInfo map[string]any
	CustomData  map[string]any
	IsActive    *bool
	// FormerTags are the tags that the device had before the edit. Then only the difference to the new ones is applied,
	// because the tags can have changed in the cloud meanwhile. Nil replaces all tags.
	FormerTags []string
	// KeepDeleted is for changes that are not about this one contact, like renaming a tag everywhere.
	KeepDeleted bool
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
	// formattedPhone is only a text to show. Many people can have the same one.
	phone = firstPhoneValue(contactInfo, "phone")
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
		// Not the contact that lists this ID as its duplicate: that list can be out of date.
		c, err = tx.FindExact(input.ExternalID)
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
		return restoreContact(tx, c, UpdateContactInput{ContactInfo: input.ContactInfo, CustomData: input.CustomData, IsActive: &input.IsActive})
	})
	if err != nil {
		return nil, err
	}
	return c, nil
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

// automaticContactFields are the parts of the custom data that devices write by themselves, for example with every
// message. They do not count as an edit, and neither does the contactInfo, which comes from WhatsApp.
var automaticContactFields = map[string]bool{
	"lastMessage": true, "lastMessageTimestamp": true, "lastSyncMessageId": true, "lastSyncMessageTimestamp": true,
	"lastSyncedMessageId": true, "lastSyncedMessageTimestamp": true, "lastSyncedCloudMessageId": true, "lastSyncedCloudMessageTimestamp": true,
	"lastProfilePictureUpdate": true, "profilePicThumb": true, "lastStatsMessageId": true,
}

func emptyContactField(value any) bool {
	switch v := value.(type) {
	case nil:
		return true
	case string:
		return v == ""
	case []any:
		return len(v) == 0
	case map[string]any:
		return len(v) == 0
	}
	return false
}

func contactFields(custom map[string]any) (map[string]any, error) {
	raw, err := mapToJSON(custom)
	if err != nil {
		return nil, err
	}
	return jsonToMap(raw)
}

// editsContact tells whether a partial update changes what a person can edit.
func editsContact(c *models.CloudContact, input UpdateContactInput) (bool, error) {
	saved, err := jsonToMap(c.CustomData)
	if err != nil {
		return false, err
	}
	fields, err := contactFields(input.CustomData)
	if err != nil {
		return false, err
	}
	for key, value := range fields {
		if !automaticContactFields[key] && !reflect.DeepEqual(value, saved[key]) && !(emptyContactField(value) && emptyContactField(saved[key])) {
			return true, nil
		}
	}
	return input.IsActive != nil && *input.IsActive != c.IsActive, nil
}

// sameEdits tells whether a device has what the cloud has. A field that the cloud never had is no difference.
func sameEdits(c *models.CloudContact, input CloudContactUpsert) (bool, error) {
	saved, err := jsonToMap(c.CustomData)
	if err != nil {
		return false, err
	}
	fields, err := contactFields(input.CustomData)
	if err != nil {
		return false, err
	}
	for key, value := range saved {
		if !automaticContactFields[key] && !reflect.DeepEqual(value, fields[key]) && !(emptyContactField(value) && emptyContactField(fields[key])) {
			return false, nil
		}
	}
	return input.IsActive == c.IsActive, nil
}

// restoreContact brings a deleted contact back as if it was added again: without the tags, notes and the like that it
// had before. They stay in it as empty fields, because a device keeps its own value of a field that it does not get.
func restoreContact(tx repositories.ContactWriter, c *models.CloudContact, input UpdateContactInput) error {
	saved, err := jsonToMap(c.CustomData)
	if err != nil {
		return err
	}
	for key, value := range saved {
		if automaticContactFields[key] {
			continue
		}
		switch value.(type) {
		case string:
			saved[key] = ""
		case []any:
			saved[key] = []any{}
		default:
			saved[key] = nil
		}
	}
	// Devices have defaults for these two, which an empty field would switch off.
	delete(saved, "functions")
	delete(saved, "isActive")
	if c.CustomData, err = mapToJSON(saved); err != nil {
		return err
	}
	c.IsDeleted = false
	c.Source = "extension"
	return updateContact(tx, c, input)
}

// personEdits tells whether a partial update has fields that only a person changes.
func personEdits(custom map[string]any) bool {
	for key := range custom {
		if !automaticContactFields[key] {
			return true
		}
	}
	return false
}

// withTagChange replaces the tags of the device by the tags of the cloud with the same change.
func withTagChange(c *models.CloudContact, input UpdateContactInput) (map[string]any, error) {
	if _, ok := input.CustomData["customTags"]; !ok || input.FormerTags == nil {
		return input.CustomData, nil
	}
	fields, err := contactFields(input.CustomData)
	if err != nil {
		return nil, err
	}
	var saved map[string]any
	// A deleted contact comes back without its former tags.
	if !c.IsDeleted {
		if saved, err = jsonToMap(c.CustomData); err != nil {
			return nil, err
		}
	}
	list := func(value any) []any { tags, _ := value.([]any); return tags }
	wanted, tags := list(fields["customTags"]), []any{}
	for _, tag := range list(saved["customTags"]) {
		name, _ := tag.(string)
		if slices.Contains(wanted, tag) || !slices.Contains(input.FormerTags, name) {
			tags = append(tags, tag)
		}
	}
	for _, tag := range wanted {
		name, _ := tag.(string)
		if !slices.Contains(tags, tag) && !slices.Contains(input.FormerTags, name) {
			tags = append(tags, tag)
		}
	}
	fields["customTags"] = tags
	return fields, nil
}

func numberIn(fields map[string]any, key string) float64 {
	number, _ := fields[key].(float64)
	return number
}

// mergeAutomaticFields stores the chat preview and the like of a device that has the same version. It reports whether
// anything changed.
func mergeAutomaticFields(c *models.CloudContact, input CloudContactUpsert) (bool, error) {
	oldInfo, err := jsonToMap(c.ContactInfo)
	if err != nil {
		return false, err
	}
	oldCustom, err := jsonToMap(c.CustomData)
	if err != nil {
		return false, err
	}
	info, err := contactFields(input.ContactInfo)
	if err != nil {
		return false, err
	}
	custom, err := contactFields(input.CustomData)
	if err != nil {
		return false, err
	}
	// Another device can have seen a newer message.
	oldPreview, _ := oldInfo["preview"].(map[string]any)
	if preview, _ := info["preview"].(map[string]any); numberIn(preview, "t") < numberIn(oldPreview, "t") {
		delete(info, "preview")
	}
	if numberIn(custom, "lastMessageTimestamp") < numberIn(oldCustom, "lastMessageTimestamp") {
		delete(custom, "lastMessage")
		delete(custom, "lastMessageTimestamp")
	}
	if err := mergeContactFields(c, info, custom); err != nil {
		return false, err
	}
	newInfo, err := jsonToMap(c.ContactInfo)
	if err != nil {
		return false, err
	}
	newCustom, err := jsonToMap(c.CustomData)
	return !reflect.DeepEqual(oldInfo, newInfo) || !reflect.DeepEqual(oldCustom, newCustom), err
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

func (s *cloudContactService) UpdateContactByUser(ctx context.Context, user *models.User, externalID string, input UpdateContactInput) (*models.CloudContact, bool, error) {
	var c *models.CloudContact
	restored := false
	err := s.contacts.WithOwner(ctx, user.TenantID, user.ID, func(tx repositories.ContactWriter) error {
		var err error
		c, err = tx.FindExact(externalID)
		if err == nil {
			if input.CustomData, err = withTagChange(c, input); err != nil {
				return err
			}
		}
		if err == nil && c.IsDeleted && !input.KeepDeleted && personEdits(input.CustomData) {
			// The user goes on with a contact that was deleted elsewhere, for example after a new message.
			active := true
			input.IsActive = &active
			restored = true
			return restoreContact(tx, c, input)
		}
		c, err = activeContact(c, err)
		if err != nil {
			return err
		}
		edited, err := editsContact(c, input)
		if err != nil {
			return err
		}
		if !edited {
			// Every message comes this way. A new version would look like an edit to the devices.
			if err := mergeContactFields(c, input.ContactInfo, input.CustomData); err != nil {
				return err
			}
			c.DataUpdatedAt = time.Now().UTC()
			return tx.Update(c)
		}
		return updateContact(tx, c, input)
	})
	if err != nil {
		return nil, false, err
	}
	return c, restored, nil
}

func (s *cloudContactService) DeleteContactByUser(ctx context.Context, user *models.User, externalID string) error {
	return s.contacts.WithOwner(ctx, user.TenantID, user.ID, func(tx repositories.ContactWriter) error {
		c, err := tx.FindExact(externalID)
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
			// A device sends each contact with its own content, also two of one person.
			c, err := tx.FindExact(input.ID)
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
				if conflict && input.Version >= c.Version {
					// A device ignores what is not newer than its own copy.
					c.Version = input.Version + 1
					if err = tx.Update(c); err != nil {
						return err
					}
				}
			case input.Version < c.Version:
				conflict = true
			case input.Version == c.Version && !input.Deleted:
				same, err := sameEdits(c, input)
				if err != nil {
					return err
				}
				if same {
					changed, err := mergeAutomaticFields(c, input)
					if err != nil {
						return err
					}
					if changed {
						c.DataUpdatedAt = time.Now().UTC()
						if err := tx.Update(c); err != nil {
							return err
						}
					}
					continue
				}
				// Both were edited since they were the same. The device takes over what is in the cloud.
				conflict = true
				c.Version++
				if err := tx.Update(c); err != nil {
					return err
				}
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
