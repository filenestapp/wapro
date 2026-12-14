package admin

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/websocket"
)

// UserResponse represents the user data structure expected by the admin portal
type UserResponse struct {
	ID                           uint       `json:"id"`
	TenantID                     uint       `json:"tenantId"`
	ExternalID                   string     `json:"externalId"`
	Email                        string     `json:"email"`
	DisplayName                  string     `json:"displayName"`
	Phone                        string     `json:"phone"`
	Role                         string     `json:"role"`
	Status                       string     `json:"status"`
	Locale                       string     `json:"locale"`
	Permissions                  string     `json:"permissions"`
	LastLoginAt                  *time.Time `json:"lastLoginAt"`
	ProfileImage                 string     `json:"profileImage"`
	WhatsAppExtensionOnline      bool       `json:"whatsappExtensionOnline"`
	WhatsAppExtensionConnections int        `json:"whatsappExtensionConnections"`
	CreatedAt                    time.Time  `json:"createdAt"`
	UpdatedAt                    time.Time  `json:"updatedAt"`
}

type AdminUsersHandler struct {
	db         *gorm.DB
	translator *i18n.Manager
	wsHandler  *websocket.Handler
}

func NewAdminUsersHandler(db *gorm.DB, translator *i18n.Manager, wsHandlers ...*websocket.Handler) *AdminUsersHandler {
	var wsHandler *websocket.Handler
	if len(wsHandlers) > 0 {
		wsHandler = wsHandlers[0]
	}
	return &AdminUsersHandler{
		db:         db,
		translator: translator,
		wsHandler:  wsHandler,
	}
}

type CreateUserRequest struct {
	TenantID     uint   `json:"tenantId" binding:"required"`
	ExternalID   string `json:"externalId" binding:"required"`
	Email        string `json:"email" binding:"required,email"`
	Password     string `json:"password" binding:"required,min=6"`
	DisplayName  string `json:"displayName"`
	Phone        string `json:"phone"`
	Role         string `json:"role"`
	Status       string `json:"status"`
	Locale       string `json:"locale"`
	Permissions  string `json:"permissions"`
	ProfileImage string `json:"profileImage"`
}

type UpdateUserRequest struct {
	TenantID     *uint   `json:"tenantId"`
	ExternalID   *string `json:"externalId"`
	Email        *string `json:"email" binding:"omitempty,email"`
	Password     *string `json:"password" binding:"omitempty,min=6"`
	DisplayName  *string `json:"displayName"`
	Phone        *string `json:"phone"`
	Role         *string `json:"role"`
	Status       *string `json:"status"`
	Locale       *string `json:"locale"`
	Permissions  *string `json:"permissions"`
	ProfileImage *string `json:"profileImage"`
}

// transformUserResponse converts User model to UserResponse
func (h *AdminUsersHandler) transformUserResponse(user *models.User) UserResponse {
	connectionCount := 0
	if h.wsHandler != nil {
		connectionCount = h.wsHandler.GetUserConnectionCount(strconv.FormatUint(uint64(user.ID), 10))
	}
	return UserResponse{
		ID:                           user.ID,
		TenantID:                     user.TenantID,
		ExternalID:                   user.ExternalID,
		Email:                        user.Email,
		DisplayName:                  user.DisplayName,
		Phone:                        user.Phone,
		Role:                         user.Role,
		Status:                       user.Status,
		Locale:                       user.Locale,
		Permissions:                  user.Permissions,
		LastLoginAt:                  user.LastLoginAt,
		ProfileImage:                 user.ProfileImage,
		WhatsAppExtensionOnline:      connectionCount > 0,
		WhatsAppExtensionConnections: connectionCount,
		CreatedAt:                    user.CreatedAt,
		UpdatedAt:                    user.UpdatedAt,
	}
}

// List retrieves all users with pagination
func (h *AdminUsersHandler) List(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "20"))
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	phoneFilter := strings.TrimSpace(c.Query("phone"))

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	offset := (page - 1) * pageSize

	var users []models.User
	var total int64

	// Build query
	query := h.db.Model(&models.User{})
	if tenantID != nil {
		query = query.Where("tenant_id = ?", *tenantID)
	}
	query = applyUserPhoneFilter(query, phoneFilter)

	// Count total
	if err := query.Count(&total).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Get users with pagination
	query = h.db.Offset(offset).Limit(pageSize).Order("created_at DESC")
	if tenantID != nil {
		query = query.Where("tenant_id = ?", *tenantID)
	}
	query = applyUserPhoneFilter(query, phoneFilter)

	if err := query.Find(&users).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	var userResponses []UserResponse
	for _, user := range users {
		userResponses = append(userResponses, h.transformUserResponse(&user))
	}

	response.SuccessWithPagination(c, userResponses, page, pageSize, total)
}

func applyUserPhoneFilter(query *gorm.DB, phone string) *gorm.DB {
	terms := buildUserPhoneFilterTerms(phone)
	if len(terms) == 0 {
		return query
	}
	if len(terms) == 1 {
		return query.Where("(phone LIKE ? OR external_id LIKE ?)", terms[0], terms[0])
	}
	return query.Where(
		"(phone LIKE ? OR external_id LIKE ? OR phone LIKE ? OR external_id LIKE ?)",
		terms[0], terms[0], terms[1], terms[1],
	)
}

func buildUserPhoneFilterTerms(phone string) []string {
	raw := strings.TrimSpace(phone)
	if raw == "" {
		return nil
	}

	terms := []string{"%" + raw + "%"}
	var digits strings.Builder
	for _, r := range raw {
		if unicode.IsDigit(r) {
			digits.WriteRune(r)
		}
	}

	digitTerm := digits.String()
	if digitTerm != "" && digitTerm != raw {
		terms = append(terms, "%"+digitTerm+"%")
	}
	return terms
}

// Get retrieves a specific user
func (h *AdminUsersHandler) Get(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var user models.User
	if err := h.db.Where("id = ?", uint(id)).First(&user).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.user.notFound"))
		} else {
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	if !ensureTenantAccess(c, user.TenantID) {
		return
	}

	response.Success(c, h.transformUserResponse(&user))
}

// Create creates a new user
func (h *AdminUsersHandler) Create(c *gin.Context) {
	var req CreateUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	scopedTenantID, ok := requireScopedTenantID(c, fmt.Sprintf("%d", req.TenantID))
	if !ok {
		return
	}
	req.TenantID = scopedTenantID

	// Check if tenant exists
	var tenant models.Tenant
	if err := h.db.Where("id = ?", req.TenantID).First(&tenant).Error; err != nil {
		response.BadRequestError(c, h.t(c, "error.tenant.notFound"))
		return
	}

	// Check if external ID already exists for this tenant
	var existingUser models.User
	if err := h.db.Where("external_id = ? AND tenant_id = ?", req.ExternalID, req.TenantID).First(&existingUser).Error; err == nil {
		response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, "error.user.externalIdExists"))
		return
	}

	// Check if email already exists for this tenant
	if err := h.db.Where("email = ? AND tenant_id = ?", req.Email, req.TenantID).First(&existingUser).Error; err == nil {
		response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, "error.user.emailExists"))
		return
	}

	user := &models.User{
		TenantID:     req.TenantID,
		ExternalID:   req.ExternalID,
		Email:        req.Email,
		Password:     req.Password, // Note: User model doesn't have SetPassword method like AdminUser
		DisplayName:  req.DisplayName,
		Phone:        req.Phone,
		Role:         req.Role,
		Status:       req.Status,
		Locale:       req.Locale,
		Permissions:  req.Permissions,
		ProfileImage: req.ProfileImage,
	}

	if user.Role == "" {
		user.Role = "user"
	}
	if user.Status == "" {
		user.Status = "active"
	}
	if user.Locale == "" {
		user.Locale = "en"
	}

	if err := h.db.Create(user).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, h.transformUserResponse(user))
}

// Update updates an existing user
func (h *AdminUsersHandler) Update(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var req UpdateUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	var user models.User
	if err := h.db.Where("id = ?", uint(id)).First(&user).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.user.notFound"))
		} else {
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	if !ensureTenantAccess(c, user.TenantID) {
		return
	}

	// Update fields if provided
	updated := false

	if req.TenantID != nil && *req.TenantID != user.TenantID {
		if _, ok := requireScopedTenantID(c, fmt.Sprintf("%d", *req.TenantID)); !ok {
			return
		}
		// Check if new tenant exists
		var tenant models.Tenant
		if err := h.db.Where("id = ?", *req.TenantID).First(&tenant).Error; err != nil {
			response.BadRequestError(c, h.t(c, "error.tenant.notFound"))
			return
		}
		user.TenantID = *req.TenantID
		updated = true
	}

	if req.ExternalID != nil && *req.ExternalID != user.ExternalID {
		// Check if new external ID already exists for this tenant
		var existingUser models.User
		if err := h.db.Where("external_id = ? AND tenant_id = ? AND id != ?", *req.ExternalID, user.TenantID, id).First(&existingUser).Error; err == nil {
			response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, "error.user.externalIdExists"))
			return
		}
		user.ExternalID = *req.ExternalID
		updated = true
	}

	if req.Email != nil && *req.Email != user.Email {
		// Check if new email already exists for this tenant
		var existingUser models.User
		if err := h.db.Where("email = ? AND tenant_id = ? AND id != ?", *req.Email, user.TenantID, id).First(&existingUser).Error; err == nil {
			response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, "error.user.emailExists"))
			return
		}
		user.Email = *req.Email
		updated = true
	}

	if req.DisplayName != nil {
		user.DisplayName = *req.DisplayName
		updated = true
	}

	if req.Phone != nil {
		user.Phone = *req.Phone
		updated = true
	}

	if req.Role != nil {
		user.Role = *req.Role
		updated = true
	}

	if req.Status != nil {
		user.Status = *req.Status
		updated = true
	}

	if req.Locale != nil {
		user.Locale = *req.Locale
		updated = true
	}

	if req.Permissions != nil {
		user.Permissions = *req.Permissions
		updated = true
	}

	if req.ProfileImage != nil {
		user.ProfileImage = *req.ProfileImage
		updated = true
	}

	if req.Password != nil {
		user.Password = *req.Password // Note: User model doesn't have SetPassword method
		updated = true
	}

	if updated {
		if err := h.db.Save(&user).Error; err != nil {
			response.InternalServerError(c, h.t(c, "error.internal"), err)
			return
		}
	}

	response.Success(c, h.transformUserResponse(&user))
}

// Delete soft deletes a user
func (h *AdminUsersHandler) Delete(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var user models.User
	if err := h.db.Where("id = ?", uint(id)).First(&user).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.user.notFound"))
		} else {
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	if !ensureTenantAccess(c, user.TenantID) {
		return
	}

	// Soft delete using GORM's built-in soft delete (User uses BaseModel with soft delete)
	if err := h.db.Delete(&user).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

// t translates a key using the locale from the context.
func (h *AdminUsersHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
