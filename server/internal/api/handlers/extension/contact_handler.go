package extension

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type ContactHandler struct {
	contacts   services.CloudContactService
	translator *i18n.Manager
	AbstractHandler
}

func NewContactHandler(service services.CloudContactService, translator *i18n.Manager) *ContactHandler {
	return &ContactHandler{contacts: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

type contactCreatePayload struct {
	ID          string         `json:"id" binding:"required"`
	ContactInfo map[string]any `json:"contactInfo"`
	CustomData  map[string]any `json:"customData"`
	IsActive    *bool          `json:"isActive"`
}

type contactUpdatePayload struct {
	ContactInfo map[string]any `json:"contactInfo"`
	CustomData  map[string]any `json:"customData"`
	IsActive    *bool          `json:"isActive"`
}

func (h *ContactHandler) List(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	filter := services.ContactFilter{
		Search: c.Query("search"),
		Limit:  getIntQuery(c, "limit", 50),
		Offset: getIntQuery(c, "offset", 0),
	}

	contacts, err := h.contacts.ListContactsByUser(c.Request.Context(), user, filter)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, h.toResponses(contacts))
}

func (h *ContactHandler) Create(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var req contactCreatePayload
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	input := services.CreateContactInput{
		ExternalID:  req.ID,
		ContactInfo: req.ContactInfo,
		CustomData:  req.CustomData,
		IsActive:    req.IsActive != nil && *req.IsActive,
	}
	contact, err := h.contacts.CreateContact(c.Request.Context(), tenant, input)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, h.toResponse(contact))
}

func (h *ContactHandler) Get(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	externalID := c.Param("externalId")
	if externalID == "" {
		response.BadRequestError(c, h.t(c, "error.contact.invalid"))
		return
	}

	contact, err := h.contacts.GetContact(c.Request.Context(), tenant, externalID)
	if err != nil {
		switch err {
		case services.ErrCloudContactNotFound:
			response.NotFoundError(c, h.t(c, "error.contact.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, h.toResponse(contact))
}

func (h *ContactHandler) Update(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	externalID := c.Param("externalId")
	if externalID == "" {
		response.BadRequestError(c, h.t(c, "error.contact.invalid"))
		return
	}

	var req contactUpdatePayload
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	if (req.ContactInfo == nil || len(req.ContactInfo) == 0) && (req.CustomData == nil || len(req.CustomData) == 0) {
		response.BadRequestError(c, h.t(c, "error.contact.invalid"))
		return
	}

	updateReq := services.UpdateContactInput{
		ContactInfo: req.ContactInfo,
		CustomData:  req.CustomData,
		IsActive:    req.IsActive,
	}

	contact, err := h.contacts.UpdateContact(c.Request.Context(), tenant, externalID, updateReq)
	if err != nil {
		switch err {
		case services.ErrCloudContactNotFound:
			response.NotFoundError(c, h.t(c, "error.contact.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, h.toResponse(contact))
}

func (h *ContactHandler) Sync(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var req struct {
		Contacts []contactCreatePayload `json:"contacts"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	addedCount := 0
	updatedCount := 0

	for _, payload := range req.Contacts {
		createReq := services.CreateContactInput{
			ExternalID:  payload.ID,
			ContactInfo: payload.ContactInfo,
			CustomData:  payload.CustomData,
			IsActive:    payload.IsActive != nil && *payload.IsActive,
		}
		updateReq := services.UpdateContactInput{
			ContactInfo: payload.ContactInfo,
			CustomData:  payload.CustomData,
			IsActive:    payload.IsActive,
		}

		_, err := h.contacts.UpdateContact(c.Request.Context(), tenant, payload.ID, updateReq)
		if err != nil {
			if errors.Is(err, services.ErrCloudContactNotFound) {
				if _, createErr := h.contacts.CreateContact(c.Request.Context(), tenant, createReq); createErr != nil {
					response.InternalServerError(c, h.t(c, "error.internal"), createErr)
					return
				}
				addedCount++
			} else {
				response.InternalServerError(c, h.t(c, "error.internal"), err)
				return
			}
		} else {
			updatedCount++
		}
	}

	synced := addedCount + updatedCount
	response.Success(c, gin.H{
		"syncedCount":  synced,
		"addedCount":   addedCount,
		"updatedCount": updatedCount,
	})
}

func (h *ContactHandler) Delete(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	externalID := c.Param("externalId")
	if externalID == "" {
		response.BadRequestError(c, h.t(c, "error.contact.invalid"))
		return
	}

	if err := h.contacts.DeleteContact(c.Request.Context(), tenant, externalID); err != nil {
		switch err {
		case services.ErrCloudContactNotFound:
			response.NotFoundError(c, h.t(c, "error.contact.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Ok(c)
}

// User-based methods (optimized for extension use)

func (h *ContactHandler) CreateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req contactCreatePayload
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	input := services.CreateContactInput{
		ExternalID:  req.ID,
		ContactInfo: req.ContactInfo,
		CustomData:  req.CustomData,
		IsActive:    req.IsActive != nil && *req.IsActive,
	}
	contact, err := h.contacts.CreateContactByUser(c.Request.Context(), user, input)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, h.toResponse(contact))
}

func (h *ContactHandler) GetByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	externalID := c.Param("externalId")
	if externalID == "" {
		response.BadRequestError(c, h.t(c, "error.contact.invalid"))
		return
	}

	contact, err := h.contacts.GetContactByUser(c.Request.Context(), user, externalID)
	if err != nil {
		switch err {
		case services.ErrCloudContactNotFound:
			response.NotFoundError(c, h.t(c, "error.contact.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, h.toResponse(contact))
}

func (h *ContactHandler) UpdateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	externalID := c.Param("externalId")
	if externalID == "" {
		response.BadRequestError(c, h.t(c, "error.contact.invalid"))
		return
	}

	var req contactUpdatePayload
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	if len(req.ContactInfo) == 0 && len(req.CustomData) == 0 {
		response.BadRequestError(c, h.t(c, "error.contact.invalid"))
		return
	}

	updateReq := services.UpdateContactInput{
		ContactInfo: req.ContactInfo,
		CustomData:  req.CustomData,
		IsActive:    req.IsActive,
	}

	contact, err := h.contacts.UpdateContactByUser(c.Request.Context(), user, externalID, updateReq)
	if err != nil {
		// Log the received contact ID for debugging
		log.Printf("[ContactHandler] UpdateByUser failed - User: %d, ExternalID: %s, Error: %v", user.ID, externalID, err)

		switch err {
		case services.ErrCloudContactNotFound:
			response.NotFoundError(c, h.t(c, "error.contact.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, h.toResponse(contact))
}

func (h *ContactHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	externalID := c.Param("externalId")
	if externalID == "" {
		response.BadRequestError(c, h.t(c, "error.contact.invalid"))
		return
	}

	// Debug logging to identify 404 issues
	fmt.Printf("DEBUG: DeleteByUser called - UserID: %d, ExternalID: '%s'\n", user.ID, externalID)

	if err := h.contacts.DeleteContactByUser(c.Request.Context(), user, externalID); err != nil {
		fmt.Printf("DEBUG: DeleteContactByUser failed - Error: %v\n", err)
		switch err {
		case services.ErrCloudContactNotFound:
			fmt.Printf("DEBUG: Contact not found in database\n")
			response.NotFoundError(c, h.t(c, "error.contact.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	fmt.Printf("DEBUG: Contact deleted successfully\n")
	response.Ok(c)
}

func (h *ContactHandler) SyncByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req struct {
		Contacts []contactCreatePayload `json:"contacts"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	addedCount := 0
	updatedCount := 0

	for _, payload := range req.Contacts {
		createReq := services.CreateContactInput{
			ExternalID:  payload.ID,
			ContactInfo: payload.ContactInfo,
			CustomData:  payload.CustomData,
			IsActive:    payload.IsActive != nil && *payload.IsActive,
		}
		updateReq := services.UpdateContactInput{
			ContactInfo: payload.ContactInfo,
			CustomData:  payload.CustomData,
			IsActive:    payload.IsActive,
		}

		_, err := h.contacts.UpdateContactByUser(c.Request.Context(), user, payload.ID, updateReq)
		if err != nil {
			if errors.Is(err, services.ErrCloudContactNotFound) {
				if _, createErr := h.contacts.CreateContactByUser(c.Request.Context(), user, createReq); createErr != nil {
					response.InternalServerError(c, h.t(c, "error.internal"), createErr)
					return
				}
				addedCount++
			} else {
				response.InternalServerError(c, h.t(c, "error.internal"), err)
				return
			}
		} else {
			updatedCount++
		}
	}

	synced := addedCount + updatedCount
	response.Success(c, gin.H{
		"syncedCount":  synced,
		"addedCount":   addedCount,
		"updatedCount": updatedCount,
	})
}

type contactResponse struct {
	ID          string         `json:"id"`
	ContactInfo map[string]any `json:"contactInfo"`
	CustomData  map[string]any `json:"customData"`
	CreatedAt   string         `json:"createdAt"`
	UpdatedAt   string         `json:"updatedAt"`
	IsActive    bool           `json:"isActive"`
}

func (h *ContactHandler) toResponse(contact *models.CloudContact) contactResponse {
	// Parse ContactInfo from JSON
	var contactInfo map[string]any
	if len(contact.ContactInfo) > 0 {
		if err := json.Unmarshal(contact.ContactInfo, &contactInfo); err != nil {
			contactInfo = make(map[string]any)
		}
	} else {
		contactInfo = make(map[string]any)
	}

	// Parse CustomData from JSON
	var customData map[string]any
	if len(contact.CustomData) > 0 {
		if err := json.Unmarshal(contact.CustomData, &customData); err != nil {
			customData = make(map[string]any)
		}
	} else {
		customData = make(map[string]any)
	}

	// Extract basic info from ContactInfo for normalization
	displayName := extractDisplayName(contactInfo, contact.ContactExternalID)
	phoneNumber := extractPhone(contactInfo, contact.ContactExternalID)

	// Normalize contactInfo
	normalizedContactInfo := normalizeContactInfo(
		contactInfo,
		contact.ContactExternalID,
		displayName,
		phoneNumber,
	)

	// Ensure customData has required fields
	if customData == nil {
		customData = make(map[string]any)
	}
	customData["customTags"] = normalizeStringSlice(customData["customTags"])
	customData["isActive"] = contact.IsActive

	return contactResponse{
		ID:          contact.ContactExternalID,
		ContactInfo: normalizedContactInfo,
		CustomData:  customData,
		CreatedAt:   formatTime(contact.CreatedAt),
		UpdatedAt:   formatTime(contact.UpdatedAt),
		IsActive:    contact.IsActive,
	}
}

func (h *ContactHandler) toResponses(contacts []models.CloudContact) []contactResponse {
	items := make([]contactResponse, 0, len(contacts))
	for i := range contacts {
		items = append(items, h.toResponse(&contacts[i]))
	}
	return items
}

func getIntQuery(c *gin.Context, key string, fallback int) int {
	if value, err := strconv.Atoi(c.Query(key)); err == nil {
		return value
	}
	return fallback
}

func formatTime(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

func decodeCustomFields(raw string) map[string]any {
	if raw == "" {
		return nil
	}
	var data map[string]any
	if err := json.Unmarshal([]byte(raw), &data); err != nil {
		return nil
	}
	return data
}

func decodeContactInfo(raw string) map[string]any {
	if raw == "" {
		return nil
	}
	var data map[string]any
	if err := json.Unmarshal([]byte(raw), &data); err != nil {
		return nil
	}
	return data
}

func normalizeContactInfo(info map[string]any, externalID, displayName, phone string) map[string]any {
	normalized := cloneMap(info)
	if normalized == nil {
		normalized = make(map[string]any)
	}

	user, server := splitExternalID(externalID)
	idValue := make(map[string]any)
	switch typed := normalized["id"].(type) {
	case map[string]any:
		idValue = cloneMap(typed)
	case map[string]string:
		idValue = make(map[string]any, len(typed))
		for k, v := range typed {
			idValue[k] = v
		}
	case string:
		idValue = map[string]any{"_serialized": typed}
	case nil:
		idValue = make(map[string]any)
	default:
		idValue = make(map[string]any)
	}
	if stringValue(idValue["_serialized"]) == "" {
		idValue["_serialized"] = externalID
	}
	if stringValue(idValue["user"]) == "" {
		idValue["user"] = user
	}
	if stringValue(idValue["server"]) == "" {
		idValue["server"] = server
	}
	normalized["id"] = idValue

	if displayName != "" {
		if stringValue(normalized["name"]) == "" {
			normalized["name"] = displayName
		}
		if stringValue(normalized["formattedName"]) == "" {
			normalized["formattedName"] = displayName
		}
		if stringValue(normalized["pushname"]) == "" {
			normalized["pushname"] = displayName
		}
	}
	if phone != "" && stringValue(normalized["phone"]) == "" {
		normalized["phone"] = phone
	}
	if _, ok := normalized["isGroup"]; !ok {
		normalized["isGroup"] = server == "g.us"
	}
	if _, ok := normalized["isUser"]; !ok {
		normalized["isUser"] = server != "g.us"
	}
	if _, ok := normalized["isWAContact"]; !ok {
		normalized["isWAContact"] = true
	}
	if _, ok := normalized["isMyContact"]; !ok {
		normalized["isMyContact"] = server != "g.us"
	}

	return normalized
}

func cloneMap(input map[string]any) map[string]any {
	if input == nil {
		return nil
	}
	cloned := make(map[string]any, len(input))
	for k, v := range input {
		if nested, ok := v.(map[string]any); ok {
			cloned[k] = cloneMap(nested)
			continue
		}
		cloned[k] = v
	}
	return cloned
}

func buildCreateRequest(id string, contactInfo map[string]any, customData map[string]any, isActive *bool) services.CreateContactInput {
	preparedCustom := prepareCustomData(customData)
	if preparedCustom != nil {
		if value, ok := preparedCustom["customTags"]; ok {
			tags := normalizeStringSlice(value)
			if tags != nil {
				preparedCustom["customTags"] = tags
			}
		}
	}

	active := true
	if isActive != nil {
		active = *isActive
	}

	return services.CreateContactInput{
		ExternalID:  id,
		ContactInfo: contactInfo,
		CustomData:  preparedCustom,
		IsActive:    active,
	}
}

func buildUpdateRequest(externalID string, contactInfo map[string]any, customData map[string]any, isActive *bool) services.UpdateContactInput {
	var request services.UpdateContactInput

	preparedCustom := prepareCustomData(customData)
	if preparedCustom != nil {
		if value, ok := preparedCustom["customTags"]; ok {
			tags := normalizeStringSlice(value)
			if tags != nil {
				preparedCustom["customTags"] = tags
			}
		}
		request.CustomData = preparedCustom
	}

	if contactInfo != nil && len(contactInfo) > 0 {
		request.ContactInfo = contactInfo
	}

	if isActive != nil {
		request.IsActive = isActive
	}

	return request
}

func prepareCustomData(input map[string]any) map[string]any {
	if len(input) == 0 {
		return nil
	}
	prepared := make(map[string]any, len(input))
	for key, value := range input {
		if key == "customTags" {
			if value == nil {
				prepared[key] = nil
				continue
			}
			tags := normalizeStringSlice(value)
			if tags != nil {
				prepared[key] = tags
			} else {
				prepared[key] = []string{}
			}
			continue
		}
		prepared[key] = value
	}
	if len(prepared) == 0 {
		return nil
	}
	return prepared
}

func extractDisplayName(contactInfo map[string]any, fallback string) string {
	if contactInfo == nil {
		record, _ := splitExternalID(fallback)
		return record
	}
	keys := []string{"formattedName", "displayName", "name", "pushname", "shortName"}
	for _, key := range keys {
		if value := stringFromMap(contactInfo, key); value != "" {
			return value
		}
	}
	if idValue, ok := contactInfo["id"]; ok {
		switch typed := idValue.(type) {
		case map[string]any:
			if user := stringFromMap(typed, "user"); user != "" {
				return user
			}
		case string:
			if user, _ := splitExternalID(typed); user != "" {
				return user
			}
		}
	}
	if fallback != "" {
		if user, _ := splitExternalID(fallback); user != "" {
			return user
		}
	}
	return fallback
}

func extractPhone(contactInfo map[string]any, fallback string) string {
	if contactInfo != nil {
		if phone := stringFromMap(contactInfo, "phone"); phone != "" {
			return phone
		}
		if idValue, ok := contactInfo["id"]; ok {
			switch typed := idValue.(type) {
			case map[string]any:
				if user := stringFromMap(typed, "user"); user != "" {
					return user
				}
			case string:
				if user, _ := splitExternalID(typed); user != "" {
					return user
				}
			}
		}
	}
	user, _ := splitExternalID(fallback)
	return user
}

func stringFromMap(data map[string]any, key string) string {
	if data == nil {
		return ""
	}
	value, ok := data[key]
	if !ok {
		return ""
	}
	return stringValue(value)
}

func stringValue(value any) string {
	switch v := value.(type) {
	case string:
		return strings.TrimSpace(v)
	case json.Number:
		return strings.TrimSpace(v.String())
	case float64:
		return strings.TrimSpace(strconv.FormatFloat(v, 'f', -1, 64))
	case float32:
		return strings.TrimSpace(strconv.FormatFloat(float64(v), 'f', -1, 32))
	case int:
		return strconv.Itoa(v)
	case int64:
		return strconv.FormatInt(v, 10)
	case int32:
		return strconv.FormatInt(int64(v), 10)
	case uint:
		return strconv.FormatUint(uint64(v), 10)
	case uint64:
		return strconv.FormatUint(v, 10)
	case uint32:
		return strconv.FormatUint(uint64(v), 10)
	default:
		return ""
	}
}

func normalizeStringSlice(value any) []string {
	switch v := value.(type) {
	case nil:
		return nil
	case []string:
		result := make([]string, 0, len(v))
		for _, item := range v {
			item = strings.TrimSpace(item)
			if item != "" {
				result = append(result, item)
			}
		}
		return result
	case []any:
		result := make([]string, 0, len(v))
		for _, item := range v {
			if str := stringValue(item); str != "" {
				result = append(result, str)
			}
		}
		return result
	case string:
		trimmed := strings.TrimSpace(v)
		if trimmed == "" {
			return nil
		}
		parts := strings.Split(trimmed, ",")
		result := make([]string, 0, len(parts))
		for _, part := range parts {
			if item := strings.TrimSpace(part); item != "" {
				result = append(result, item)
			}
		}
		return result
	default:
		return nil
	}
}

func splitExternalID(externalID string) (string, string) {
	parts := strings.SplitN(externalID, "@", 2)
	user := ""
	server := "c.us"
	if len(parts) > 0 {
		user = parts[0]
	}
	if len(parts) > 1 && parts[1] != "" {
		server = parts[1]
	}
	return user, server
}
