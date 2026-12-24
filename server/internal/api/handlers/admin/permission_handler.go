package admin

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type AdminPermissionHandler struct {
	db         *gorm.DB
	translator *i18n.Manager
}

func NewAdminPermissionHandler(db *gorm.DB, translator *i18n.Manager) *AdminPermissionHandler {
	return &AdminPermissionHandler{
		db:         db,
		translator: translator,
	}
}

type CreatePermissionRequest struct {
	Name        string `json:"name" binding:"required"`
	DisplayName string `json:"displayName" binding:"required"`
	Resource    string `json:"resource" binding:"required"`
	Action      string `json:"action" binding:"required"`
	Description string `json:"description"`
}

type UpdatePermissionRequest struct {
	Name        string `json:"name"`
	DisplayName string `json:"displayName"`
	Resource    string `json:"resource"`
	Action      string `json:"action"`
	Description string `json:"description"`
}

// t translates a key using the locale from the context.
func (h *AdminPermissionHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}

func (h *AdminPermissionHandler) ListPermissions(c *gin.Context) {
	pageStr := c.DefaultQuery("page", "1")
	pageSizeStr := c.DefaultQuery("pageSize", "20")
	resource := c.Query("resource")
	search := c.Query("search")

	page, _ := strconv.Atoi(pageStr)
	pageSize, _ := strconv.Atoi(pageSizeStr)

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	var permissions []models.AdminPermission
	var total int64
	query := h.db.Model(&models.AdminPermission{})
	if resource != "" {
		query = query.Where("resource = ?", resource)
	}
	if search != "" {
		keyword := "%" + search + "%"
		query = query.Where(
			"name LIKE ? OR display_name LIKE ? OR resource LIKE ? OR action LIKE ? OR description LIKE ?",
			keyword,
			keyword,
			keyword,
			keyword,
			keyword,
		)
	}

	// Get total count
	if err := query.Count(&total).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Get paginated permissions
	offset := (page - 1) * pageSize
	if err := query.Order("resource ASC, action ASC, name ASC").Limit(pageSize).Offset(offset).Find(&permissions).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.SuccessWithPagination(c, permissions, page, pageSize, total)
}

func (h *AdminPermissionHandler) GetPermission(c *gin.Context) {
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}

	var permission models.AdminPermission
	if err := h.db.First(&permission, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.permission.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, permission)
}

func (h *AdminPermissionHandler) CreatePermission(c *gin.Context) {
	var req CreatePermissionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Check if permission with same name already exists
	var existing models.AdminPermission
	if err := h.db.Where("name = ?", req.Name).First(&existing).Error; err == nil {
		response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, "error.permission.alreadyExists"))
		return
	}

	permission := models.AdminPermission{
		Name:        req.Name,
		DisplayName: req.DisplayName,
		Resource:    req.Resource,
		Action:      req.Action,
		Description: req.Description,
	}

	if err := h.db.Create(&permission).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, permission)
}

func (h *AdminPermissionHandler) UpdatePermission(c *gin.Context) {
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}

	var permission models.AdminPermission
	if err := h.db.First(&permission, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.permission.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	var req UpdatePermissionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Update fields
	if req.Name != "" {
		permission.Name = req.Name
	}
	if req.DisplayName != "" {
		permission.DisplayName = req.DisplayName
	}
	if req.Resource != "" {
		permission.Resource = req.Resource
	}
	if req.Action != "" {
		permission.Action = req.Action
	}
	if req.Description != "" {
		permission.Description = req.Description
	}

	if err := h.db.Save(&permission).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, permission)
}

func (h *AdminPermissionHandler) DeletePermission(c *gin.Context) {
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}

	var permission models.AdminPermission
	if err := h.db.First(&permission, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.permission.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Hard delete
	if err := h.db.Unscoped().Delete(&permission).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}
