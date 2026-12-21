package admin

import (
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// AdminAdminUserResponse represents the admin user data structure expected by the admin portal
type AdminAdminUserResponse struct {
	ID           uint       `json:"id"`
	TenantID     *uint      `json:"tenantId,omitempty"`
	TenantCode   string     `json:"tenantCode,omitempty"`
	TenantName   string     `json:"tenantName,omitempty"`
	Username     string     `json:"username"`
	Email        string     `json:"email"`
	DisplayName  string     `json:"displayName"`
	Role         string     `json:"role"`
	IsSuperAdmin bool       `json:"isSuperAdmin"`
	IsActive     bool       `json:"isActive"`
	LastLoginAt  *time.Time `json:"lastLoginAt"`
	CreatedBy    *uint      `json:"createdBy"`
	UpdatedBy    *uint      `json:"updatedBy"`
	CreatedAt    time.Time  `json:"createdAt"`
	UpdatedAt    time.Time  `json:"updatedAt"`
}

type AdminAdminUsersHandler struct {
	db         *gorm.DB
	translator *i18n.Manager
}

func NewAdminAdminUsersHandler(db *gorm.DB, translator *i18n.Manager) *AdminAdminUsersHandler {
	return &AdminAdminUsersHandler{
		db:         db,
		translator: translator,
	}
}

type CreateAdminAdminUserRequest struct {
	TenantID     *uint  `json:"tenantId"`
	Username     string `json:"username" binding:"required"`
	Email        string `json:"email" binding:"required,email"`
	Password     string `json:"password" binding:"required,min=6"`
	DisplayName  string `json:"displayName"`
	Role         string `json:"role"`
	IsSuperAdmin bool   `json:"isSuperAdmin"`
}

type UpdateAdminAdminUserRequest struct {
	TenantID     *uint   `json:"tenantId"`
	Username     *string `json:"username"`
	Email        *string `json:"email" binding:"omitempty,email"`
	Password     *string `json:"password" binding:"omitempty,min=6"`
	DisplayName  *string `json:"displayName"`
	Role         *string `json:"role"`
	IsSuperAdmin *bool   `json:"isSuperAdmin"`
	IsActive     *bool   `json:"isActive"`
}

// transformAdminAdminUserResponse converts AdminUser model to AdminAdminUserResponse
func (h *AdminAdminUsersHandler) transformAdminAdminUserResponse(user *models.AdminUser) AdminAdminUserResponse {
	var tenantID *uint
	var tenantCode, tenantName string
	if user.TenantID != nil {
		tenantID = user.TenantID
	}
	if user.Tenant != nil {
		tenantCode = user.Tenant.Code
		tenantName = user.Tenant.Name
	}

	return AdminAdminUserResponse{
		ID:           user.ID,
		TenantID:     tenantID,
		TenantCode:   tenantCode,
		TenantName:   tenantName,
		Username:     user.Username,
		Email:        user.Email,
		DisplayName:  user.DisplayName,
		Role:         user.Role,
		IsSuperAdmin: middleware.IsAdminSuperAdmin(user),
		IsActive:     user.IsActive,
		LastLoginAt:  user.LastLoginAt,
		CreatedBy:    user.CreatedBy,
		UpdatedBy:    user.UpdatedBy,
		CreatedAt:    user.CreatedAt,
		UpdatedAt:    user.UpdatedAt,
	}
}

// List retrieves all admin users with pagination
func (h *AdminAdminUsersHandler) List(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "20"))
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	offset := (page - 1) * pageSize

	var users []models.AdminUser
	var total int64

	// Count total
	countQuery := middleware.ApplyAdminTenantScope(c, h.db.Model(&models.AdminUser{}), "tenant_id")
	if err := countQuery.Count(&total).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Get users with pagination
	query := middleware.ApplyAdminTenantScope(c, h.db.Preload("Tenant"), "tenant_id")
	if err := query.Offset(offset).Limit(pageSize).
		Order("created_at DESC").
		Find(&users).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	var userResponses []AdminAdminUserResponse
	for _, user := range users {
		userResponses = append(userResponses, h.transformAdminAdminUserResponse(&user))
	}

	response.SuccessWithPagination(c, userResponses, page, pageSize, total)
}

// Get retrieves a specific admin user
func (h *AdminAdminUsersHandler) Get(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var user models.AdminUser
	query := middleware.ApplyAdminTenantScope(c, h.db.Preload("Tenant"), "tenant_id")
	if err := query.Where("id = ?", uint(id)).First(&user).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.user.notFound"))
		} else {
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, h.transformAdminAdminUserResponse(&user))
}

// Create creates a new admin user
func (h *AdminAdminUsersHandler) Create(c *gin.Context) {
	currentUser, exists := middleware.GetAdminUser(c)
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.required"))
		return
	}

	var req CreateAdminAdminUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	if !middleware.IsAdminSuperAdmin(currentUser) {
		if currentUser.TenantID == nil {
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Tenant access denied")
			return
		}
		req.TenantID = currentUser.TenantID
		req.IsSuperAdmin = false
		if req.Role == "super_admin" {
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Tenant admin cannot create super admin")
			return
		}
	}

	// Check if username already exists
	var existingUser models.AdminUser
	if err := h.db.Where("username = ?", req.Username).First(&existingUser).Error; err == nil {
		response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, "error.user.usernameExists"))
		return
	}

	// Check if email already exists
	if err := h.db.Where("email = ?", req.Email).First(&existingUser).Error; err == nil {
		response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, "error.user.emailExists"))
		return
	}

	user := &models.AdminUser{
		TenantID:     req.TenantID,
		Username:     req.Username,
		Email:        req.Email,
		DisplayName:  req.DisplayName,
		Role:         req.Role,
		IsSuperAdmin: req.IsSuperAdmin || req.Role == "super_admin",
		IsActive:     true,
	}

	if user.IsSuperAdmin {
		user.Role = "super_admin"
		user.TenantID = nil
	} else if user.Role == "" {
		user.Role = "admin"
	}

	if user.TenantID != nil {
		var tenant models.Tenant
		if err := h.db.Where("id = ?", *user.TenantID).First(&tenant).Error; err != nil {
			response.BadRequestError(c, h.t(c, "error.tenant.notFound"))
			return
		}
	}
	if !user.IsSuperAdmin && !h.adminRoleExistsForScope(c, user.Role, user.TenantID) {
		response.BadRequestError(c, "Admin role not found in tenant scope")
		return
	}

	// Set password
	if err := user.SetPassword(req.Password); err != nil {
		response.InternalServerError(c, h.t(c, "error.password.hashFailed"), err)
		return
	}

	if err := h.db.Create(user).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, h.transformAdminAdminUserResponse(user))
}

func writeAdminEditConflict(c *gin.Context, err error) bool {
	if errors.Is(err, services.ErrInsufficientPerms) {
		response.Error(c, http.StatusForbidden, http.StatusForbidden, "Insufficient permissions")
		return true
	}
	if errors.Is(err, repositories.ErrProtectedAdminIdentity) {
		response.Error(c, http.StatusConflict, http.StatusConflict, "This administrator is linked to the workspace owner. You cannot change the linked identity or delete it here.")
		return true
	}
	if errors.Is(err, repositories.ErrLinkIdentityChanged) || errors.Is(err, gorm.ErrRecordNotFound) {
		response.Error(c, http.StatusConflict, http.StatusConflict, "This administrator changed. Refresh the account and try again.")
		return true
	}
	return false
}

// Update updates an existing admin user
func (h *AdminAdminUsersHandler) Update(c *gin.Context) {
	currentUser, exists := middleware.GetAdminUser(c)
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.required"))
		return
	}

	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var req UpdateAdminAdminUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	var user models.AdminUser
	query := middleware.ApplyAdminTenantScope(c, h.db.Preload("Tenant"), "tenant_id")
	if err := query.Where("id = ?", uint(id)).First(&user).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.user.notFound"))
		} else {
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	original := user
	// Update fields if provided
	updated := false

	if req.Username != nil && *req.Username != user.Username {
		// Check if new username already exists
		var existingUser models.AdminUser
		if err := h.db.Where("username = ? AND id != ?", *req.Username, id).First(&existingUser).Error; err == nil {
			response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, "error.user.usernameExists"))
			return
		}
		user.Username = *req.Username
		updated = true
	}

	if req.Email != nil && *req.Email != user.Email {
		// Check if new email already exists
		var existingUser models.AdminUser
		if err := h.db.Where("email = ? AND id != ?", *req.Email, id).First(&existingUser).Error; err == nil {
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

	if req.TenantID != nil {
		if !middleware.IsAdminSuperAdmin(currentUser) {
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Tenant admin cannot move admin users across tenants")
			return
		}
		var tenant models.Tenant
		if err := h.db.Where("id = ?", *req.TenantID).First(&tenant).Error; err != nil {
			response.BadRequestError(c, h.t(c, "error.tenant.notFound"))
			return
		}
		user.TenantID = req.TenantID
		updated = true
	}

	if req.Role != nil {
		if !middleware.IsAdminSuperAdmin(currentUser) && *req.Role == "super_admin" {
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Tenant admin cannot assign super admin role")
			return
		}
		user.Role = *req.Role
		updated = true
	}

	if req.IsSuperAdmin != nil {
		if !middleware.IsAdminSuperAdmin(currentUser) {
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Tenant admin cannot assign super admin role")
			return
		}
		user.IsSuperAdmin = *req.IsSuperAdmin
		if user.IsSuperAdmin {
			user.Role = "super_admin"
			user.TenantID = nil
		}
		updated = true
	}

	if req.IsActive != nil {
		user.IsActive = *req.IsActive
		updated = true
	}

	if req.Password != nil {
		if err := user.SetPassword(*req.Password); err != nil {
			response.InternalServerError(c, h.t(c, "error.password.hashFailed"), err)
			return
		}
		updated = true
	}

	if !user.IsSuperAdmin && !h.adminRoleExistsForScope(c, user.Role, user.TenantID) {
		response.BadRequestError(c, "Admin role not found in tenant scope")
		return
	}

	if updated {
		if err := repositories.NewAdminUserRepository(h.db).ApplyAdminEdit(c.Request.Context(), original, &user, adminWriteCredential(c, "admin_users:update")); err != nil {
			if writeAdminEditConflict(c, err) {
				return
			}
			response.InternalServerError(c, h.t(c, "error.internal"), err)
			return
		}
	}

	response.Success(c, h.transformAdminAdminUserResponse(&user))
}

// Delete soft deletes an admin user
func (h *AdminAdminUsersHandler) Delete(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var user models.AdminUser
	query := middleware.ApplyAdminTenantScope(c, h.db, "tenant_id")
	if err := query.Where("id = ?", uint(id)).First(&user).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.user.notFound"))
		} else {
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	// Hard delete for AdminUser (since AdminUser doesn't use soft delete)
	if err := repositories.NewAdminUserRepository(h.db).ApplyAdminEdit(c.Request.Context(), user, nil, adminWriteCredential(c, "admin_users:delete")); err != nil {
		if writeAdminEditConflict(c, err) {
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

// t translates a key using the locale from the context.
func (h *AdminAdminUsersHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}

func (h *AdminAdminUsersHandler) adminRoleExistsForScope(c *gin.Context, roleName string, tenantID *uint) bool {
	switch roleName {
	case "", "admin", "viewer", "super_admin":
		return true
	}

	query := h.db.WithContext(c.Request.Context()).
		Model(&models.AdminRole{}).
		Where("name = ? AND is_active = ?", roleName, true)
	if tenantID == nil {
		query = query.Where("tenant_id IS NULL")
	} else {
		query = query.Where("tenant_id = ? OR tenant_id IS NULL", *tenantID)
	}

	var count int64
	return query.Count(&count).Error == nil && count > 0
}
