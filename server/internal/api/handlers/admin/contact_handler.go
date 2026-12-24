package admin

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// ContactResponse represents the contact data structure expected by the admin portal
type ContactResponse = services.AdminContactContact

type AdminContactHandler struct {
	contactService services.AdminContactService
	translator     *i18n.Manager
}

func NewAdminContactHandler(contactService services.AdminContactService, translator *i18n.Manager) *AdminContactHandler {
	return &AdminContactHandler{
		contactService: contactService,
		translator:     translator,
	}
}

type CreateContactRequest struct {
	TenantID     uint           `json:"tenantId" binding:"required"`
	ExternalID   string         `json:"externalId" binding:"required"`
	DisplayName  string         `json:"displayName" binding:"required"`
	PhoneNumber  string         `json:"phoneNumber" binding:"required"`
	Email        string         `json:"email"`
	Tags         string         `json:"tags"`
	Locale       string         `json:"locale"`
	Notes        string         `json:"notes"`
	ContactInfo  map[string]any `json:"contactInfo"`
	CustomFields map[string]any `json:"customFields"`
	IsActive     *bool          `json:"isActive"`
}

type UpdateContactRequest struct {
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

// t translates a key using the locale from the context.
func (h *AdminContactHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}

func (h *AdminContactHandler) ListContacts(c *gin.Context) {
	h.listContacts(c, nil)
}

func (h *AdminContactHandler) ListContactsByWhatsAppUserPhone(c *gin.Context) {
	phone := c.Query("phone")
	if phone == "" {
		response.BadRequestError(c, "phone is required")
		return
	}
	h.listContacts(c, &phone)
}

func (h *AdminContactHandler) GetContactByChatUser(c *gin.Context) {
	chatID := c.Query("chatId")
	if chatID == "" {
		response.BadRequestError(c, "chatId is required")
		return
	}

	userIDRaw := c.Query("userId")
	if userIDRaw == "" {
		response.BadRequestError(c, "userId is required")
		return
	}
	userID, err := strconv.ParseUint(userIDRaw, 10, 32)
	if err != nil || userID == 0 {
		response.BadRequestError(c, "Invalid userId")
		return
	}

	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}

	contact, err := h.contactService.GetContactByChatIDAndUserID(c.Request.Context(), tenantID, uint(userID), chatID)
	if err != nil {
		if err == services.ErrAdminContactNotFound {
			response.NotFoundError(c, h.t(c, "error.contact.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if !ensureTenantAccess(c, contact.TenantID) {
		return
	}

	response.Success(c, *contact)
}

func (h *AdminContactHandler) GetContactsByChatID(c *gin.Context) {
	chatID := strings.TrimSpace(c.Query("chatId"))
	if chatID == "" {
		response.BadRequestError(c, "chatId is required")
		return
	}

	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}

	contacts, err := h.contactService.GetContactsByChatID(c.Request.Context(), tenantID, chatID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, contacts)
}

func (h *AdminContactHandler) listContacts(c *gin.Context, userPhone *string) {
	pageStr := c.DefaultQuery("page", "1")
	pageSizeStr := c.DefaultQuery("pageSize", "20")
	tenantIDStr := c.Query("tenantId")
	userIDStr := c.Query("userId")
	search := c.Query("search")

	page, _ := strconv.Atoi(pageStr)
	pageSize, _ := strconv.Atoi(pageSizeStr)

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	tenantID, ok := resolveScopedTenantID(c, tenantIDStr)
	if !ok {
		return
	}

	// Parse user ID
	var userID *uint
	if userIDStr != "" {
		if id, err := strconv.ParseUint(userIDStr, 10, 32); err == nil {
			idUint := uint(id)
			userID = &idUint
		}
	}

	if userPhone != nil {
		foundUserID, err := h.contactService.FindWhatsAppUserIDByPhone(c.Request.Context(), tenantID, *userPhone)
		if err != nil {
			response.InternalServerError(c, h.t(c, "error.internal"), err)
			return
		}
		if foundUserID == nil {
			response.SuccessWithPagination(c, []ContactResponse{}, page, pageSize, 0)
			return
		}
		userID = foundUserID
	}

	// Build filter
	filter := services.AdminContactFilter{
		TenantID: tenantID,
		UserID:   userID,
		Search:   search,
		Page:     page,
		PageSize: pageSize,
	}

	// Call service
	result, err := h.contactService.ListContacts(c.Request.Context(), filter)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.SuccessWithPagination(c, result.Contacts, page, pageSize, result.Total)
}

func (h *AdminContactHandler) GetContact(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, "Invalid contact ID")
		return
	}

	contact, err := h.contactService.GetContact(c.Request.Context(), uint(id))
	if err != nil {
		if err == services.ErrAdminContactNotFound {
			response.NotFoundError(c, h.t(c, "error.contact.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if !ensureTenantAccess(c, contact.TenantID) {
		return
	}

	response.Success(c, *contact)
}

func (h *AdminContactHandler) CreateContact(c *gin.Context) {
	var req CreateContactRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	tenantID, ok := requireScopedTenantID(c, strconv.FormatUint(uint64(req.TenantID), 10))
	if !ok {
		return
	}
	req.TenantID = tenantID

	input := services.CreateAdminContactInput{
		TenantID:     req.TenantID,
		ExternalID:   req.ExternalID,
		DisplayName:  req.DisplayName,
		PhoneNumber:  req.PhoneNumber,
		Email:        req.Email,
		Tags:         req.Tags,
		Locale:       req.Locale,
		Notes:        req.Notes,
		ContactInfo:  req.ContactInfo,
		CustomFields: req.CustomFields,
		IsActive:     req.IsActive,
	}

	contact, err := h.contactService.CreateContact(c.Request.Context(), input)
	if err != nil {
		if err.Error() == "tenant not found" {
			response.BadRequestError(c, h.t(c, "error.tenant.notFound"))
			return
		}
		if err.Error() == "contact with external ID already exists" {
			response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, "error.contact.alreadyExists"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, *contact)
}

func (h *AdminContactHandler) UpdateContact(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, "Invalid contact ID")
		return
	}

	var req UpdateContactRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	existing, err := h.contactService.GetContact(c.Request.Context(), uint(id))
	if err != nil {
		if err == services.ErrAdminContactNotFound {
			response.NotFoundError(c, h.t(c, "error.contact.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	if !ensureTenantAccess(c, existing.TenantID) {
		return
	}

	input := services.UpdateAdminContactInput{
		DisplayName:  req.DisplayName,
		PhoneNumber:  req.PhoneNumber,
		Email:        req.Email,
		Tags:         req.Tags,
		Locale:       req.Locale,
		Notes:        req.Notes,
		ContactInfo:  req.ContactInfo,
		CustomFields: req.CustomFields,
		IsActive:     req.IsActive,
	}

	contact, err := h.contactService.UpdateContact(c.Request.Context(), uint(id), input)
	if err != nil {
		if err == services.ErrAdminContactNotFound {
			response.NotFoundError(c, h.t(c, "error.contact.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, *contact)
}

func (h *AdminContactHandler) DeleteContact(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, "Invalid contact ID")
		return
	}

	contact, err := h.contactService.GetContact(c.Request.Context(), uint(id))
	if err != nil {
		if err == services.ErrAdminContactNotFound {
			response.NotFoundError(c, h.t(c, "error.contact.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	if !ensureTenantAccess(c, contact.TenantID) {
		return
	}

	if err := h.contactService.DeleteContact(c.Request.Context(), uint(id)); err != nil {
		if err == services.ErrAdminContactNotFound {
			response.NotFoundError(c, h.t(c, "error.contact.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}
