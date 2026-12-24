package admin

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type WhatsAppRoleHandler struct {
	roleService services.WhatsAppRoleService
	translator  *i18n.Manager
}

func NewWhatsAppRoleHandler(roleService services.WhatsAppRoleService, translator *i18n.Manager) *WhatsAppRoleHandler {
	return &WhatsAppRoleHandler{
		roleService: roleService,
		translator:  translator,
	}
}

type CreateWhatsAppRoleRequest struct {
	Name        string `json:"name" binding:"required"`
	Description string `json:"description"`
	IsDefault   bool   `json:"isDefault"`
}

type UpdateWhatsAppRoleRequest struct {
	Name        *string `json:"name"`
	Description *string `json:"description"`
	IsActive    *bool   `json:"isActive"`
	IsDefault   *bool   `json:"isDefault"`
}

type UpdateWhatsAppRolePermissionsRequest struct {
	SmartReply       bool            `json:"smartReply"`
	Translate        bool            `json:"translate"`
	Screenshot       bool            `json:"screenshot"`
	QuickReply       bool            `json:"quickReply"`
	MessageFunctions bool            `json:"messageFunctions"`
	Pages            map[string]bool `json:"pages"`
	Operations       map[string]bool `json:"operations"`
}

type UpdateWhatsAppRoleActionsRequest struct {
	ActionIDs []uint `json:"actionIds" binding:"required"`
	Checked   []int  `json:"checked" binding:"required"`
}

// ListRoles GET /api/admin/tenants/:tenantId/whatsapp-roles
func (h *WhatsAppRoleHandler) ListRoles(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	roles, err := h.roleService.GetAllRoles(c.Request.Context(), tenant.ID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"roles": roles})
}

// GetRole GET /api/admin/tenants/:tenantId/whatsapp-roles/:roleId
func (h *WhatsAppRoleHandler) GetRole(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	roleID, err := strconv.ParseUint(c.Param("roleId"), 10, 32)
	if err != nil {
		response.BadRequestError(c, "Invalid role ID")
		return
	}

	role, err := h.roleService.GetRole(c.Request.Context(), tenant.ID, uint(roleID))
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"role": role})
}

// CreateRole POST /api/admin/tenants/:tenantId/whatsapp-roles
func (h *WhatsAppRoleHandler) CreateRole(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var req CreateWhatsAppRoleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	role, err := h.roleService.CreateRole(c.Request.Context(), tenant.ID, req.Name, req.Description, req.IsDefault)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"role": role})
}

// UpdateRole PUT /api/admin/tenants/:tenantId/whatsapp-roles/:roleId
func (h *WhatsAppRoleHandler) UpdateRole(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	roleID, err := strconv.ParseUint(c.Param("roleId"), 10, 32)
	if err != nil {
		response.BadRequestError(c, "Invalid role ID")
		return
	}

	var req UpdateWhatsAppRoleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	role, err := h.roleService.UpdateRole(c.Request.Context(), tenant.ID, uint(roleID), req.Name, req.Description, req.IsActive, req.IsDefault)
	if err != nil {
		h.roleWriteFailed(c, err)
		return
	}

	response.Success(c, gin.H{"role": role})
}

// DeleteRole DELETE /api/admin/tenants/:tenantId/whatsapp-roles/:roleId
func (h *WhatsAppRoleHandler) DeleteRole(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	roleID, err := strconv.ParseUint(c.Param("roleId"), 10, 32)
	if err != nil {
		response.BadRequestError(c, "Invalid role ID")
		return
	}

	if err := h.roleService.DeleteRole(c.Request.Context(), tenant.ID, uint(roleID)); err != nil {
		h.roleWriteFailed(c, err)
		return
	}

	response.Success(c, gin.H{"message": "Role deleted successfully"})
}

// GetRolePermissions GET /api/admin/tenants/:tenantId/whatsapp-roles/:roleId/permissions
func (h *WhatsAppRoleHandler) GetRolePermissions(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	roleID, err := strconv.ParseUint(c.Param("roleId"), 10, 32)
	if err != nil {
		response.BadRequestError(c, "Invalid role ID")
		return
	}

	permissions, err := h.roleService.GetRolePermissions(c.Request.Context(), tenant.ID, uint(roleID))
	if err != nil {
		if errors.Is(err, services.ErrRolePermissionsUnavailable) {
			response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Role permissions unavailable. Please retry.")
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"permissions": permissions})
}

// UpdateRolePermissions PUT /api/admin/tenants/:tenantId/whatsapp-roles/:roleId/permissions
func (h *WhatsAppRoleHandler) UpdateRolePermissions(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	roleID, err := strconv.ParseUint(c.Param("roleId"), 10, 32)
	if err != nil {
		response.BadRequestError(c, "Invalid role ID")
		return
	}

	var req UpdateWhatsAppRolePermissionsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	permissions := &services.RolePermissionDTO{
		SmartReply:       req.SmartReply,
		Translate:        req.Translate,
		Screenshot:       req.Screenshot,
		QuickReply:       req.QuickReply,
		MessageFunctions: req.MessageFunctions,
		Pages:            req.Pages,
		Operations:       req.Operations,
	}

	if err := h.roleService.UpdateRolePermissions(c.Request.Context(), tenant.ID, uint(roleID), permissions); err != nil {
		if errors.Is(err, services.ErrRolePermissionsUnavailable) {
			response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Role permissions unavailable. Please retry.")
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"message": "Permissions updated successfully"})
}

// GetRoleActions GET /api/admin/tenants/:tenantId/whatsapp-roles/:roleId/actions
func (h *WhatsAppRoleHandler) GetRoleActions(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	roleID, err := strconv.ParseUint(c.Param("roleId"), 10, 32)
	if err != nil {
		response.BadRequestError(c, "Invalid role ID")
		return
	}

	actions, err := h.roleService.GetRoleActions(c.Request.Context(), tenant.ID, uint(roleID))
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"actions": actions})
}

// UpdateRoleActions PUT /api/admin/tenants/:tenantId/whatsapp-roles/:roleId/actions
func (h *WhatsAppRoleHandler) UpdateRoleActions(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	roleID, err := strconv.ParseUint(c.Param("roleId"), 10, 32)
	if err != nil {
		response.BadRequestError(c, "Invalid role ID")
		return
	}

	var req UpdateWhatsAppRoleActionsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	if len(req.ActionIDs) != len(req.Checked) {
		response.BadRequestError(c, "ActionIDs and Checked arrays must have the same length")
		return
	}

	if err := h.roleService.UpdateRoleActions(c.Request.Context(), tenant.ID, uint(roleID), req.ActionIDs, req.Checked); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"message": "Actions updated successfully"})
}

func (h *WhatsAppRoleHandler) roleWriteFailed(c *gin.Context, err error) {
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		response.NotFoundError(c, h.t(c, "error.notFound"))
	case errors.Is(err, repositories.ErrDefaultRoleKept), errors.Is(err, repositories.ErrDefaultRoleNeeded), errors.Is(err, repositories.ErrRoleInUse):
		response.Error(c, http.StatusConflict, http.StatusConflict, err.Error())
	default:
		response.InternalServerError(c, h.t(c, "error.internal"), err)
	}
}

func (h *WhatsAppRoleHandler) mustTenant(c *gin.Context) *models.Tenant {
	// First try to get from extension tenant context (if middleware is used)
	tenantValue, exists := c.Get(string(middleware.TenantContextKey))
	if exists {
		if tenant, ok := tenantValue.(*models.Tenant); ok && tenant != nil {
			if _, hasAdminScope := middleware.GetAdminScope(c); hasAdminScope && !ensureTenantAccess(c, tenant.ID) {
				return nil
			}
			return tenant
		}
	}

	// Admin context: always enforce scoped tenant resolution (never trust raw tenantId)
	if _, hasAdminScope := middleware.GetAdminScope(c); hasAdminScope {
		tenantID, ok := requireScopedTenantID(c, c.Query("tenantId"))
		if !ok {
			return nil
		}
		return &models.Tenant{BaseModel: models.BaseModel{ID: tenantID}}
	}

	// Non-admin fallback
	tenantID, err := h.getTenantIDFromQuery(c)
	if err != nil {
		response.BadRequestError(c, "tenantId query parameter is required")
		return nil
	}

	return &models.Tenant{BaseModel: models.BaseModel{ID: tenantID}}
}

func (h *WhatsAppRoleHandler) getTenantIDFromQuery(c *gin.Context) (uint, error) {
	tenantIDStr := c.Query("tenantId")
	if tenantIDStr == "" {
		return 0, fmt.Errorf("tenantId query parameter is required")
	}

	tenantID, err := strconv.ParseUint(tenantIDStr, 10, 32)
	if err != nil {
		return 0, err
	}

	return uint(tenantID), nil
}

func (h *WhatsAppRoleHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
