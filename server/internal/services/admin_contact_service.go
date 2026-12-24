package services

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

var (
	ErrAdminContactNotFound = fmt.Errorf("admin contact not found")
)

// AdminContactContact represents the contact data structure for admin portal
type AdminContactContact struct {
	ID               uint      `json:"id"`
	TenantID         uint      `json:"tenantId"`
	UserID           uint      `json:"userId"`
	ExternalID       string    `json:"externalId"`
	DisplayName      string    `json:"displayName"`
	PhoneNumber      string    `json:"phoneNumber"`
	Email            string    `json:"email"`
	Tags             string    `json:"tags"`
	Locale           string    `json:"locale"`
	Notes            string    `json:"notes"`
	IsActive         bool      `json:"isActive"`
	LastSeenAt       *string   `json:"lastSeenAt"`
	CreatedAt        time.Time `json:"createdAt"`
	UpdatedAt        time.Time `json:"updatedAt"`
	Avatar           string    `json:"avatar"`
	LastMessage      string    `json:"lastMessage"`
	LastMessageType  string    `json:"lastMessageType,omitempty"` // of a message without text, such as an image
	LastMessageTime  *string   `json:"lastMessageTime"`
	PreviewMessageID string    `json:"previewMessageId,omitempty"`
	PreviewTimestamp int64     `json:"previewTimestamp,omitempty"`
	HasChat          *bool     `json:"hasChat"`
	Server           string    `json:"server,omitempty"`
}

type AdminContactFilter struct {
	TenantID *uint
	UserID   *uint
	Search   string
	Page     int
	PageSize int
}

type AdminContactPaginatedResult struct {
	Contacts []AdminContactContact
	Total    int64
}

type AdminContactService interface {
	ListContacts(ctx context.Context, filter AdminContactFilter) (*AdminContactPaginatedResult, error)
	FindWhatsAppUserIDByPhone(ctx context.Context, tenantID *uint, phone string) (*uint, error)
	FindWhatsAppUserByPhone(ctx context.Context, tenantID *uint, phone string) (*models.User, error)
	WhatsAppUserBelongsToTenant(ctx context.Context, userID uint, tenantID uint) (bool, error)
	FindChatContactsByPhone(ctx context.Context, tenantID *uint, phone string) ([]models.CloudContact, error)
	GetContactsByChatID(ctx context.Context, tenantID *uint, chatID string) ([]AdminContactContact, error)
	GetContactByChatIDAndUserID(ctx context.Context, tenantID *uint, userID uint, chatID string) (*AdminContactContact, error)
	GetContact(ctx context.Context, id uint) (*AdminContactContact, error)
	CreateContact(ctx context.Context, input CreateAdminContactInput) (*AdminContactContact, error)
	UpdateContact(ctx context.Context, id uint, input UpdateAdminContactInput) (*AdminContactContact, error)
	DeleteContact(ctx context.Context, id uint) error
}

type CreateAdminContactInput struct {
	TenantID     uint           `json:"tenantId"`
	ExternalID   string         `json:"externalId"`
	DisplayName  string         `json:"displayName"`
	PhoneNumber  string         `json:"phoneNumber"`
	Email        string         `json:"email"`
	Tags         string         `json:"tags"`
	Locale       string         `json:"locale"`
	Notes        string         `json:"notes"`
	ContactInfo  map[string]any `json:"contactInfo"`
	CustomFields map[string]any `json:"customFields"`
	IsActive     *bool          `json:"isActive"`
}

// UpdateAdminContactInput holds the fields to change. An empty email, tag list or note clears the field.
type UpdateAdminContactInput struct {
	DisplayName  string         `json:"displayName"`
	PhoneNumber  string         `json:"phoneNumber"`
	Email        *string        `json:"email"`
	Tags         *string        `json:"tags"`
	Locale       string         `json:"locale"`
	Notes        *string        `json:"notes"`
	ContactInfo  map[string]any `json:"contactInfo"`
	CustomFields map[string]any `json:"customFields"`
	IsActive     *bool          `json:"isActive"`
}

type adminContactService struct {
	db       *gorm.DB
	contacts repositories.CloudContactRepository
}

type adminContactWithExtra struct {
	models.CloudContact
	ContactAvatar string `json:"contact_avatar"`
}

func NewAdminContactService(db *gorm.DB, contacts repositories.CloudContactRepository) AdminContactService {
	return &adminContactService{
		db:       db,
		contacts: contacts,
	}
}

func adminContactSearchFields() []string {
	return []string{
		"cloud_contacts.contact_external_id",
		"cloud_contacts.display_name",
		"cloud_contacts.phone",
		"CAST(cloud_contacts.contact_info AS CHAR)",
	}
}

func adminContactAvatarSelectExpression() string {
	avatarPaths := []string{
		"$.profilePicThumb",
		"$.profilePicThumbObj.img",
		"$.profilePicThumbObj.imgFull",
		"$.profilePicUrl",
		"$.profilePicURL",
		"$.profilePic",
		"$.profilePicture",
		"$.profileImage",
		"$.avatar",
		"$.picture",
		"$.photo",
		"$.img",
		"$.imgFull",
		"$.eurl",
		"$.url",
		"$.thumbnail",
		"$.thumb",
	}
	expressions := make([]string, 0, len(avatarPaths)*2)
	for _, path := range avatarPaths {
		expressions = append(expressions,
			fmt.Sprintf("NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(cloud_contacts.custom_data, '%s')), ''), 'null')", path),
			fmt.Sprintf("NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(cloud_contacts.contact_info, '%s')), ''), 'null')", path),
		)
	}
	return "COALESCE(" + strings.Join(expressions, ", ") + ") as contact_avatar"
}

func applyAdminContactSearch(query *gorm.DB, search string) *gorm.DB {
	search = strings.TrimSpace(search)
	if search == "" {
		return query
	}

	searchPattern := "%" + search + "%"
	conditions := make([]string, 0, len(adminContactSearchFields()))
	args := make([]any, 0, len(adminContactSearchFields()))
	for _, field := range adminContactSearchFields() {
		conditions = append(conditions, field+" LIKE ?")
		args = append(args, searchPattern)
	}

	return query.Where("("+strings.Join(conditions, " OR ")+")", args...)
}

func adminUserPhoneLookupTokens(phone string) []string {
	raw := strings.TrimSpace(phone)
	raw = strings.TrimPrefix(raw, "+")

	var digits strings.Builder
	for _, r := range raw {
		if r >= '0' && r <= '9' {
			digits.WriteRune(r)
		}
	}

	values := []string{raw, digits.String()}
	if d := digits.String(); len(d) > 8 {
		values = append(values, d[len(d)-8:])
	}

	seen := make(map[string]struct{}, len(values))
	tokens := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, exists := seen[value]; exists {
			continue
		}
		seen[value] = struct{}{}
		tokens = append(tokens, value)
	}
	return tokens
}

func adminUserPhoneLookupNormalizedExpression() string {
	return "REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(users.phone, '+', ''), ' ', ''), '-', ''), '(', ''), ')', '')"
}

func cloudContactHasChat(contact models.CloudContact) bool {
	if len(contact.ContactInfo) == 0 {
		return false
	}

	var data map[string]any
	if err := json.Unmarshal(contact.ContactInfo, &data); err != nil {
		return false
	}

	if hasChat, ok := data["hasChat"].(bool); ok {
		return hasChat
	}
	if nested, ok := data["contactInfo"].(map[string]any); ok {
		if hasChat, ok := nested["hasChat"].(bool); ok {
			return hasChat
		}
	}
	return false
}

func filterHasChatContactsDedupeByExternalID(contacts []models.CloudContact) []models.CloudContact {
	seen := make(map[string]struct{}, len(contacts))
	filtered := make([]models.CloudContact, 0, len(contacts))
	for _, contact := range contacts {
		externalID := strings.TrimSpace(contact.ContactExternalID)
		if externalID == "" || !cloudContactHasChat(contact) {
			continue
		}
		if _, exists := seen[externalID]; exists {
			continue
		}
		seen[externalID] = struct{}{}
		filtered = append(filtered, contact)
	}
	return filtered
}

func applyAdminContactFilters(query *gorm.DB, filter AdminContactFilter) *gorm.DB {
	if filter.TenantID != nil {
		query = query.Where("cloud_contacts.tenant_id = ?", *filter.TenantID)
	}

	if filter.UserID != nil {
		query = query.Where("cloud_contacts.user_id = ?", *filter.UserID)
	}

	return applyAdminContactSearch(query, filter.Search)
}

func adminContactByChatUserConditions(tenantID *uint, userID uint, chatID string) ([]string, []any) {
	conditions := []string{
		"cloud_contacts.is_deleted = ?",
		"cloud_contacts.contact_external_id = ?",
		"cloud_contacts.user_id = ?",
	}
	args := []any{false, chatID, userID}
	if tenantID != nil {
		conditions = append(conditions, "cloud_contacts.tenant_id = ?")
		args = append(args, *tenantID)
	}
	return conditions, args
}

func adminContactByChatIDConditions(tenantID *uint, chatID string) ([]string, []any) {
	conditions := []string{
		"cloud_contacts.is_deleted = ?",
		"cloud_contacts.contact_external_id = ?",
	}
	args := []any{false, chatID}
	if tenantID != nil {
		conditions = append(conditions, "cloud_contacts.tenant_id = ?")
		args = append(args, *tenantID)
	}
	return conditions, args
}

func (s *adminContactService) FindWhatsAppUserIDByPhone(ctx context.Context, tenantID *uint, phone string) (*uint, error) {
	user, err := s.FindWhatsAppUserByPhone(ctx, tenantID, phone)
	if err != nil || user == nil {
		return nil, err
	}
	return &user.ID, nil
}

// FindWhatsAppUserByPhone returns both owner keys from the same scoped lookup.
// A platform search can omit the tenant, but contact reads must use the matched one.
func (s *adminContactService) FindWhatsAppUserByPhone(ctx context.Context, tenantID *uint, phone string) (*models.User, error) {
	tokens := adminUserPhoneLookupTokens(phone)
	if len(tokens) == 0 {
		return nil, nil
	}

	query := s.db.WithContext(ctx).Model(&models.User{}).Select("id", "tenant_id")
	if tenantID != nil {
		query = query.Where("tenant_id = ?", *tenantID)
	}

	var user models.User
	if err := query.Where("users.phone IN ? OR "+adminUserPhoneLookupNormalizedExpression()+" IN ?", tokens, tokens).Order("users.id ASC").First(&user).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, nil
		}
		return nil, err
	}
	return &user, nil
}

func (s *adminContactService) WhatsAppUserBelongsToTenant(ctx context.Context, userID uint, tenantID uint) (bool, error) {
	var count int64
	if err := s.db.WithContext(ctx).Model(&models.User{}).Where("id = ? AND tenant_id = ?", userID, tenantID).Count(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

func (s *adminContactService) FindChatContactsByPhone(ctx context.Context, tenantID *uint, phone string) ([]models.CloudContact, error) {
	contacts, err := s.contacts.FindByPhone(ctx, tenantID, phone)
	if err != nil {
		return nil, err
	}
	return filterHasChatContactsDedupeByExternalID(contacts), nil
}

func (s *adminContactService) GetContactsByChatID(ctx context.Context, tenantID *uint, chatID string) ([]AdminContactContact, error) {
	conditions, args := adminContactByChatIDConditions(tenantID, strings.TrimSpace(chatID))

	var contactsWithExtras []adminContactWithExtra
	if err := s.db.WithContext(ctx).
		Table("cloud_contacts").
		Select("cloud_contacts.*, "+adminContactAvatarSelectExpression()).
		Where(strings.Join(conditions, " AND "), args...).
		Order("cloud_contacts.data_updated_at DESC, cloud_contacts.id ASC").
		Find(&contactsWithExtras).Error; err != nil {
		return nil, err
	}

	contacts := make([]AdminContactContact, len(contactsWithExtras))
	for i, contact := range contactsWithExtras {
		contacts[i] = s.transformContactResponseWithExtras(&contact.CloudContact, contact)
	}
	return contacts, nil
}

func (s *adminContactService) GetContactByChatIDAndUserID(ctx context.Context, tenantID *uint, userID uint, chatID string) (*AdminContactContact, error) {
	conditions, args := adminContactByChatUserConditions(tenantID, userID, strings.TrimSpace(chatID))

	var contact adminContactWithExtra
	if err := s.db.WithContext(ctx).
		Table("cloud_contacts").
		Select("cloud_contacts.*, "+adminContactAvatarSelectExpression()).
		Where(strings.Join(conditions, " AND "), args...).
		First(&contact).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, ErrAdminContactNotFound
		}
		return nil, err
	}

	result := s.transformContactResponseWithExtras(&contact.CloudContact, contact)
	return &result, nil
}

func (s *adminContactService) ListContacts(ctx context.Context, filter AdminContactFilter) (*AdminContactPaginatedResult, error) {
	// Build base query from cloud_contacts only. Contact avatars must come from
	// contact_info/custom_data, not from the owning WhatsApp user.
	query := s.db.WithContext(ctx).
		Table("cloud_contacts").
		Select("cloud_contacts.*, "+adminContactAvatarSelectExpression()).
		Where("cloud_contacts.is_deleted = ?", false)

	query = applyAdminContactFilters(query, filter)

	// Get total count
	var total int64
	countQuery := s.db.WithContext(ctx).Table("cloud_contacts").Where("cloud_contacts.is_deleted = ?", false)
	countQuery = applyAdminContactFilters(countQuery, filter)
	if err := countQuery.Count(&total).Error; err != nil {
		return nil, err
	}

	// Apply pagination — sort by data_updated_at DESC
	offset := (filter.Page - 1) * filter.PageSize
	if err := query.Order("cloud_contacts.data_updated_at DESC").Limit(filter.PageSize).Offset(offset).Error; err != nil {
		return nil, err
	}

	// Execute query and get results
	var contactsWithExtras []adminContactWithExtra
	if err := query.Find(&contactsWithExtras).Error; err != nil {
		return nil, err
	}

	// Transform to response format
	contacts := make([]AdminContactContact, len(contactsWithExtras))
	for i, contact := range contactsWithExtras {
		contacts[i] = s.transformContactResponseWithExtras(&contact.CloudContact, contact)
	}

	return &AdminContactPaginatedResult{
		Contacts: contacts,
		Total:    total,
	}, nil
}

func (s *adminContactService) GetContact(ctx context.Context, id uint) (*AdminContactContact, error) {
	var contact models.CloudContact
	if err := s.db.WithContext(ctx).Where("is_deleted = ?", false).First(&contact, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, ErrAdminContactNotFound
		}
		return nil, err
	}

	result := s.transformContactResponse(&contact)
	return &result, nil
}

func (s *adminContactService) CreateContact(ctx context.Context, input CreateAdminContactInput) (*AdminContactContact, error) {
	// Check if tenant exists
	var tenant models.Tenant
	if err := s.db.WithContext(ctx).First(&tenant, input.TenantID).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, fmt.Errorf("tenant not found")
		}
		return nil, err
	}

	// Check if contact with external ID already exists for this tenant
	var existing models.CloudContact
	if err := s.db.WithContext(ctx).Where("tenant_id = ? AND contact_external_id = ? AND is_deleted = ?",
		input.TenantID, input.ExternalID, false).First(&existing).Error; err == nil {
		return nil, fmt.Errorf("contact with external ID already exists")
	}

	isActive := true
	if input.IsActive != nil {
		isActive = *input.IsActive
	}

	// Build ContactInfo from individual fields and provided ContactInfo
	contactInfo := make(map[string]any)
	if input.ContactInfo != nil {
		contactInfo = input.ContactInfo
	}
	if input.DisplayName != "" {
		contactInfo["displayName"] = input.DisplayName
	}
	if input.PhoneNumber != "" {
		contactInfo["phoneNumber"] = input.PhoneNumber
	}
	if input.Locale != "" {
		contactInfo["locale"] = input.Locale
	}

	// Extract server from contactInfo or set default
	server := ""
	if s, ok := contactInfo["server"].(string); ok {
		server = s
	} else if s, ok := input.ContactInfo["server"].(string); ok {
		server = s
	}

	// Convert ContactInfo to JSON
	contactInfoJSON, err := json.Marshal(contactInfo)
	if err != nil {
		return nil, err
	}

	// Convert CustomFields to JSON
	customData := input.CustomFields
	if customData == nil {
		customData = make(map[string]any)
	}
	if input.Email != "" {
		customData[contactEmailKey] = input.Email
	}
	if input.Tags != "" {
		customData[contactTagsKey] = splitContactTags(input.Tags)
	}
	if input.Notes != "" {
		customData[contactNotesKey] = input.Notes
	}
	customDataJSON, err := json.Marshal(customData)
	if err != nil {
		return nil, err
	}

	contact := models.CloudContact{
		TenantID:          input.TenantID,
		ContactExternalID: input.ExternalID,
		ContactInfo:       contactInfoJSON,
		CustomData:        customDataJSON,
		Server:            server,
		DisplayName:       input.DisplayName,
		Phone:             input.PhoneNumber,
		IsActive:          isActive,
		Version:           1,
		DataUpdatedAt:     time.Now(),
		Source:            "admin",
		IsDeleted:         false,
	}

	if err := s.db.WithContext(ctx).Create(&contact).Error; err != nil {
		return nil, err
	}

	// Reload the contact to get the latest data
	if err := s.db.WithContext(ctx).Where("is_deleted = ?", false).First(&contact, contact.ID).Error; err != nil {
		return nil, err
	}

	result := s.transformContactResponse(&contact)
	return &result, nil
}

func (s *adminContactService) UpdateContact(ctx context.Context, id uint, input UpdateAdminContactInput) (*AdminContactContact, error) {
	var contact models.CloudContact
	if err := s.db.WithContext(ctx).Where("is_deleted = ?", false).First(&contact, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return nil, ErrAdminContactNotFound
		}
		return nil, err
	}

	// Parse existing ContactInfo
	var contactInfo map[string]any
	if len(contact.ContactInfo) > 0 {
		if err := json.Unmarshal(contact.ContactInfo, &contactInfo); err != nil {
			contactInfo = make(map[string]any)
		}
	} else {
		contactInfo = make(map[string]any)
	}

	// Parse existing CustomData
	var customData map[string]any
	if len(contact.CustomData) > 0 {
		if err := json.Unmarshal(contact.CustomData, &customData); err != nil {
			customData = make(map[string]any)
		}
	} else {
		customData = make(map[string]any)
	}

	// Update ContactInfo fields
	if input.DisplayName != "" {
		contactInfo["displayName"] = input.DisplayName
	}
	if input.PhoneNumber != "" {
		contactInfo["phoneNumber"] = input.PhoneNumber
	}
	if input.Locale != "" {
		contactInfo["locale"] = input.Locale
	}

	// Extract server from contactInfo if it exists in the update
	server := contact.Server
	if s, ok := contactInfo["server"].(string); ok {
		server = s
	}

	// Update with provided ContactInfo
	if input.ContactInfo != nil {
		for k, v := range input.ContactInfo {
			contactInfo[k] = v
		}
	}

	// Update with provided CustomFields
	if input.CustomFields != nil {
		for k, v := range input.CustomFields {
			customData[k] = v
		}
	}
	if input.Email != nil {
		customData[contactEmailKey] = *input.Email
		delete(contactInfo, "email")
	}
	if input.Tags != nil {
		customData[contactTagsKey] = splitContactTags(*input.Tags)
	}
	if input.Notes != nil {
		customData[contactNotesKey] = *input.Notes
	}

	// Convert back to JSON
	contactInfoJSON, err := json.Marshal(contactInfo)
	if err != nil {
		return nil, err
	}
	customDataJSON, err := json.Marshal(customData)
	if err != nil {
		return nil, err
	}

	// Update fields
	contact.ContactInfo = contactInfoJSON
	contact.CustomData = customDataJSON
	contact.Server = server
	if input.DisplayName != "" {
		contact.DisplayName = input.DisplayName
	}
	if input.PhoneNumber != "" {
		contact.Phone = input.PhoneNumber
	}
	if input.IsActive != nil {
		contact.IsActive = *input.IsActive
	}
	contact.Version++
	contact.DataUpdatedAt = time.Now()

	if err := s.db.WithContext(ctx).Save(&contact).Error; err != nil {
		return nil, err
	}

	// Reload the contact to get the latest data
	if err := s.db.WithContext(ctx).Where("is_deleted = ?", false).First(&contact, contact.ID).Error; err != nil {
		return nil, err
	}

	result := s.transformContactResponse(&contact)
	return &result, nil
}

func (s *adminContactService) DeleteContact(ctx context.Context, id uint) error {
	var contact models.CloudContact
	if err := s.db.WithContext(ctx).Where("is_deleted = ?", false).First(&contact, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return ErrAdminContactNotFound
		}
		return err
	}

	// Soft delete by setting is_deleted flag
	contact.IsDeleted = true
	contact.Version++
	contact.DataUpdatedAt = time.Now()
	if err := s.db.WithContext(ctx).Save(&contact).Error; err != nil {
		return err
	}

	return nil
}

// transformContactResponse converts CloudContact to AdminContactContact for admin portal compatibility
func (s *adminContactService) transformContactResponse(contact *models.CloudContact) AdminContactContact {
	response := AdminContactContact{
		ID:         contact.ID,
		TenantID:   contact.TenantID,
		UserID:     contact.UserID,
		ExternalID: contact.ContactExternalID,
		IsActive:   contact.IsActive,
		CreatedAt:  contact.CreatedAt,
		UpdatedAt:  contact.UpdatedAt,
		// Use direct fields from model for better performance
		DisplayName: contact.DisplayName,
		PhoneNumber: contact.Phone,
	}

	// Parse ContactInfo JSON to extract additional fields
	var contactInfo map[string]any
	if len(contact.ContactInfo) > 0 {
		if err := json.Unmarshal(contact.ContactInfo, &contactInfo); err == nil {
			// For backward compatibility, if direct fields are empty, try to get from JSON
			if response.DisplayName == "" {
				if displayName, ok := contactInfo["displayName"].(string); ok {
					response.DisplayName = displayName
				}
			}
			if response.PhoneNumber == "" {
				if phoneNumber, ok := contactInfo["phoneNumber"].(string); ok {
					response.PhoneNumber = phoneNumber
				} else if phone, ok := contactInfo["phone"].(string); ok {
					response.PhoneNumber = phone
				}
			}
			if email, ok := contactInfo["email"].(string); ok {
				response.Email = email
			}
			if locale, ok := contactInfo["locale"].(string); ok {
				response.Locale = locale
			}
			if lastSeenAt, ok := contactInfo["lastSeenAt"].(string); ok && lastSeenAt != "" {
				response.LastSeenAt = &lastSeenAt
			}
			if hasChat, ok := contactInfo["hasChat"].(bool); ok {
				response.HasChat = &hasChat
			}
			if server, ok := contactInfo["server"].(string); ok {
				response.Server = server
			}
			response.Avatar = extractContactAvatar(contactInfo)
		}
	}

	var customData map[string]any
	if len(contact.CustomData) > 0 {
		if err := json.Unmarshal(contact.CustomData, &customData); err == nil {
			if response.Avatar == "" {
				response.Avatar = extractContactAvatar(customData)
			}
			applyContactCustomData(&response, customData)
		}
	}

	return response
}

// transformContactResponseWithExtras converts CloudContact with extra user data to AdminContactContact
func (s *adminContactService) transformContactResponseWithExtras(contact *models.CloudContact, extras adminContactWithExtra) AdminContactContact {
	response := AdminContactContact{
		ID:         contact.ID,
		TenantID:   contact.TenantID,
		UserID:     contact.UserID,
		ExternalID: contact.ContactExternalID,
		IsActive:   contact.IsActive,
		CreatedAt:  contact.CreatedAt,
		UpdatedAt:  contact.UpdatedAt,
		// Use direct fields from model for better performance
		DisplayName: contact.DisplayName,
		PhoneNumber: contact.Phone,
	}

	// Parse ContactInfo JSON to extract additional fields
	var contactInfo map[string]any
	if len(contact.ContactInfo) > 0 {
		if err := json.Unmarshal(contact.ContactInfo, &contactInfo); err == nil {
			// For backward compatibility, if direct fields are empty, try to get from JSON
			if response.DisplayName == "" {
				if displayName, ok := contactInfo["displayName"].(string); ok {
					response.DisplayName = displayName
				}
			}
			if response.PhoneNumber == "" {
				if phoneNumber, ok := contactInfo["phoneNumber"].(string); ok {
					response.PhoneNumber = phoneNumber
				} else if phone, ok := contactInfo["phone"].(string); ok {
					response.PhoneNumber = phone
				}
			}
			if email, ok := contactInfo["email"].(string); ok {
				response.Email = email
			}
			if locale, ok := contactInfo["locale"].(string); ok {
				response.Locale = locale
			}
			if lastSeenAt, ok := contactInfo["lastSeenAt"].(string); ok && lastSeenAt != "" {
				response.LastSeenAt = &lastSeenAt
			}

			if hasChat, ok := contactInfo["hasChat"].(bool); ok {
				response.HasChat = &hasChat
			}
			if server, ok := contactInfo["server"].(string); ok {
				response.Server = server
			}
			response.Avatar = extractContactAvatar(contactInfo)
			if preview, ok := contactInfo["preview"].(map[string]any); ok {
				applyContactInfoPreview(&response, preview)
			}
		}
	}

	// Parse CustomData JSON to extract email, tags, notes and last message
	var customData map[string]any
	if len(contact.CustomData) > 0 {
		if err := json.Unmarshal(contact.CustomData, &customData); err == nil {
			if response.Avatar == "" {
				response.Avatar = extractContactAvatar(customData)
			}

			applyContactCustomData(&response, customData)

			// Extract last message preview from custom_data. Newer extension payloads
			// store this as an object: { id, body, type }.
			if lastMsg, ok := customData["lastMessage"]; ok && response.LastMessage == "" && response.LastMessageType == "" {
				response.LastMessage, response.LastMessageType = formatContactPreviewMessage(lastMsg)
			}

			// Extract last message time from custom_data
			if lastMsgTime, ok := customData["lastMessageTime"]; ok && response.LastMessageTime == nil {
				response.LastMessageTime = formatContactPreviewTime(lastMsgTime)
			}
			if response.LastMessageTime == nil {
				if lastMsgTimestamp, ok := customData["lastMessageTimestamp"]; ok {
					response.LastMessageTime = formatContactPreviewTime(lastMsgTimestamp)
				}
			}
		}
	}
	if response.Avatar == "" {
		response.Avatar = extras.ContactAvatar
	}

	return response
}

// Where devices keep the email, the tags and the notes of a contact, in its custom data.
const (
	contactEmailKey = "email"
	contactTagsKey  = "customTags"
	contactNotesKey = "notes"
)

func applyContactCustomData(response *AdminContactContact, customData map[string]any) {
	if email, ok := customData[contactEmailKey].(string); ok {
		response.Email = email
	}
	switch tags := customData[contactTagsKey].(type) {
	case []any:
		response.Tags = strings.Join(normalizeTags(stringSliceFromAny(tags)), ", ")
	case string:
		response.Tags = strings.Join(splitContactTags(tags), ", ")
	}
	if notes, ok := customData[contactNotesKey].(string); ok {
		response.Notes = notes
	}
}

// splitContactTags reads tags that are separated by commas.
func splitContactTags(tags string) []string {
	return normalizeTags(strings.Split(tags, ","))
}

func extractContactAvatar(contactInfo map[string]any) string {
	for _, key := range []string{
		"profilePicThumb",
		"profilePicThumbObj",
		"profilePicUrl",
		"profilePicURL",
		"profilePic",
		"profilePicture",
		"profileImage",
		"avatar",
		"picture",
		"photo",
		"img",
	} {
		if value, ok := contactInfo[key].(string); ok && value != "" {
			return value
		}
		if value, ok := contactInfo[key].(map[string]any); ok {
			if avatar := extractContactAvatar(value); avatar != "" {
				return avatar
			}
		}
	}
	for _, key := range []string{"imgFull", "eurl", "url", "thumbnail", "thumb"} {
		if value, ok := contactInfo[key].(string); ok && value != "" {
			return value
		}
	}
	return ""
}

func applyContactInfoPreview(response *AdminContactContact, preview map[string]any) {
	if messageID := formatContactPreviewMessageID(preview["id"]); messageID != "" {
		response.PreviewMessageID = messageID
	}
	if previewTimestamp := parseContactPreviewTimestamp(preview["t"]); previewTimestamp > 0 {
		response.PreviewTimestamp = previewTimestamp
		response.LastMessageTime = formatContactPreviewUnixTimestamp(previewTimestamp)
	}
	if response.LastMessage == "" {
		response.LastMessage, response.LastMessageType = formatContactPreviewMessage(preview)
	}
}

func formatContactPreviewMessageID(value any) string {
	switch typed := value.(type) {
	case string:
		return typed
	case map[string]any:
		if serialized, ok := typed["_serialized"].(string); ok && serialized != "" {
			return serialized
		}
		if id, ok := typed["id"].(string); ok && id != "" {
			return id
		}
	}
	return ""
}

// formatContactPreviewMessage returns the text of a message, or the type of a message without text.
func formatContactPreviewMessage(value any) (text, messageType string) {
	switch typed := value.(type) {
	case string:
		return typed, ""
	case map[string]any:
		for _, key := range []string{"body", "message", "text"} {
			if text, ok := typed[key].(string); ok && text != "" {
				return text, ""
			}
		}
		// "chat" is a text message.
		if messageType, ok := typed["type"].(string); ok && messageType != "chat" {
			return "", messageType
		}
	}
	return "", ""
}

func formatContactPreviewTime(value any) *string {
	timestamp := parseContactPreviewTimestamp(value)
	if timestamp > 0 {
		return formatContactPreviewUnixTimestamp(timestamp)
	}
	return nil
}

func parseContactPreviewTimestamp(value any) int64 {
	switch typed := value.(type) {
	case string:
		if typed == "" {
			return 0
		}
		if parsed, err := time.Parse(time.RFC3339, typed); err == nil {
			return parsed.Unix()
		}
		if parsedFloat, err := strconv.ParseFloat(typed, 64); err == nil {
			return normalizeContactPreviewUnixTimestamp(int64(parsedFloat))
		}
	case float64:
		return normalizeContactPreviewUnixTimestamp(int64(typed))
	case int64:
		return normalizeContactPreviewUnixTimestamp(typed)
	case int:
		return normalizeContactPreviewUnixTimestamp(int64(typed))
	}
	return 0
}

func normalizeContactPreviewUnixTimestamp(timestamp int64) int64 {
	if timestamp <= 0 {
		return 0
	}
	if timestamp > 1_000_000_000_000 {
		return timestamp / 1000
	}
	return timestamp
}

func formatContactPreviewUnixTimestamp(timestamp int64) *string {
	timestamp = normalizeContactPreviewUnixTimestamp(timestamp)
	if timestamp <= 0 {
		return nil
	}
	formatted := time.Unix(timestamp, 0).UTC().Format(time.RFC3339)
	return &formatted
}
