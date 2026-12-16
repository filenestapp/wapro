package admin

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type AdminTenantHandler struct {
	db         *gorm.DB
	translator *i18n.Manager
}

func NewAdminTenantHandler(db *gorm.DB, translator *i18n.Manager) *AdminTenantHandler {
	return &AdminTenantHandler{
		db:         db,
		translator: translator,
	}
}

type CreateTenantRequest struct {
	AdminUserID  *uint  `json:"adminUserId"`
	ExternalID   string `json:"externalId" binding:"required"`
	Name         string `json:"name" binding:"required"`
	Locale       string `json:"locale"`
	BillingEmail string `json:"billingEmail" binding:"required,email"`
	IsActive     *bool  `json:"isActive"`
}

type UpdateTenantRequest struct {
	AdminUserID  *uint  `json:"adminUserId"`
	Name         string `json:"name"`
	Locale       string `json:"locale"`
	BillingEmail string `json:"billingEmail"`
	IsActive     *bool  `json:"isActive"`
}

// t translates a key using the locale from the context.
func (h *AdminTenantHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}

func (h *AdminTenantHandler) ListTenants(c *gin.Context) {
	pageStr := c.DefaultQuery("page", "1")
	pageSizeStr := c.DefaultQuery("pageSize", "20")

	page, _ := strconv.Atoi(pageStr)
	pageSize, _ := strconv.Atoi(pageSizeStr)

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	var tenants []models.Tenant
	var total int64

	if scope, exists := middleware.GetAdminScope(c); exists && !scope.IsSuperAdmin && scope.TenantID != nil {
		var tenant models.Tenant
		if err := h.db.First(&tenant, *scope.TenantID).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				response.SuccessWithPagination(c, []models.Tenant{}, page, pageSize, 0)
				return
			}
			response.InternalServerError(c, h.t(c, "error.internal"), err)
			return
		}
		response.SuccessWithPagination(c, []models.Tenant{tenant}, 1, 1, 1)
		return
	}

	// Get total count
	if err := h.db.Model(&models.Tenant{}).Count(&total).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Get paginated tenants
	offset := (page - 1) * pageSize
	if err := h.db.Order("created_at DESC").Limit(pageSize).Offset(offset).Find(&tenants).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.SuccessWithPagination(c, tenants, page, pageSize, total)
}

func (h *AdminTenantHandler) GetTenant(c *gin.Context) {
	id := c.Param("id")
	tenantID, err := strconv.ParseUint(id, 10, 64)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}
	if !ensureTenantAccess(c, uint(tenantID)) {
		return
	}

	var tenant models.Tenant
	if err := h.db.First(&tenant, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.tenant.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, tenant)
}

func (h *AdminTenantHandler) CreateTenant(c *gin.Context) {
	if scope, exists := middleware.GetAdminScope(c); exists && !scope.IsSuperAdmin {
		response.Error(c, http.StatusForbidden, http.StatusForbidden, "Only super admin can create tenants")
		return
	}

	var req CreateTenantRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Check if tenant with external ID already exists
	var existing models.Tenant
	if err := h.db.Where("external_id = ?", req.ExternalID).First(&existing).Error; err == nil {
		response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, "error.tenant.alreadyExists"))
		return
	}

	isActive := true
	if req.IsActive != nil {
		isActive = *req.IsActive
	}

	code, err := h.generateUniqueTenantCode()
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	tenant := models.Tenant{
		AdminUserID:  req.AdminUserID,
		ExternalID:   req.ExternalID,
		Code:         code,
		Name:         req.Name,
		Locale:       req.Locale,
		BillingEmail: req.BillingEmail,
		IsActive:     isActive,
	}

	if err := h.db.Create(&tenant).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, tenant)
}

func (h *AdminTenantHandler) UpdateTenant(c *gin.Context) {
	id := c.Param("id")
	tenantID, err := strconv.ParseUint(id, 10, 64)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}
	if !ensureTenantAccess(c, uint(tenantID)) {
		return
	}

	var tenant models.Tenant
	if err := h.db.First(&tenant, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.tenant.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	var req UpdateTenantRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Update fields
	if req.AdminUserID != nil {
		if scope, exists := middleware.GetAdminScope(c); exists && !scope.IsSuperAdmin {
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Only super admin can reassign tenant admin")
			return
		}
		tenant.AdminUserID = req.AdminUserID
	}
	if req.Name != "" {
		tenant.Name = req.Name
	}
	if req.Locale != "" {
		tenant.Locale = req.Locale
	}
	if req.BillingEmail != "" {
		tenant.BillingEmail = req.BillingEmail
	}
	if req.IsActive != nil {
		tenant.IsActive = *req.IsActive
	}

	if err := h.db.Save(&tenant).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, tenant)
}

func (h *AdminTenantHandler) DeleteTenant(c *gin.Context) {
	if scope, exists := middleware.GetAdminScope(c); exists && !scope.IsSuperAdmin {
		response.Error(c, http.StatusForbidden, http.StatusForbidden, "Only super admin can delete tenants")
		return
	}

	id := c.Param("id")

	var tenant models.Tenant
	if err := h.db.First(&tenant, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.tenant.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Deactivate tenant instead of hard-deleting relational history
	if err := h.db.Model(&tenant).Update("is_active", false).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

func (h *AdminTenantHandler) generateUniqueTenantCode() (string, error) {
	const maxAttempts = 5
	for i := 0; i < maxAttempts; i++ {
		buf := make([]byte, 4)
		if _, err := rand.Read(buf); err != nil {
			return "", err
		}
		code := hex.EncodeToString(buf)
		var count int64
		if err := h.db.Model(&models.Tenant{}).Where("code = ?", code).Count(&count).Error; err != nil {
			return "", err
		}
		if count == 0 {
			return code, nil
		}
	}
	return "", fmt.Errorf("failed to generate unique tenant code after %d attempts", maxAttempts)
}
