package admin

import (
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type AdminSessionHandler struct {
	db         *gorm.DB
	translator *i18n.Manager
}

func NewAdminSessionHandler(db *gorm.DB, translator *i18n.Manager) *AdminSessionHandler {
	return &AdminSessionHandler{
		db:         db,
		translator: translator,
	}
}

// t translates a key using the locale from the context.
func (h *AdminSessionHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}

func (h *AdminSessionHandler) ListSessions(c *gin.Context) {
	pageStr := c.DefaultQuery("page", "1")
	pageSizeStr := c.DefaultQuery("pageSize", "20")
	adminUserIDStr := c.Query("adminUserId")

	page, _ := strconv.Atoi(pageStr)
	pageSize, _ := strconv.Atoi(pageSizeStr)

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	var sessions []models.AdminSession
	var total int64

	query := h.db.Model(&models.AdminSession{}).Preload("AdminUser")
	if scope, ok := middleware.GetAdminScope(c); ok && !scope.IsSuperAdmin && scope.TenantID != nil {
		query = query.Joins("JOIN admin_users ON admin_users.id = admin_sessions.admin_user_id").
			Where("admin_users.tenant_id = ?", *scope.TenantID)
	}

	// Filter by admin user if specified
	if adminUserIDStr != "" {
		adminUserID, _ := strconv.Atoi(adminUserIDStr)
		if adminUserID > 0 {
			query = query.Where("admin_user_id = ?", adminUserID)
		}
	}

	// Get total count
	if err := query.Count(&total).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Get paginated sessions
	offset := (page - 1) * pageSize
	if err := query.Order("created_at DESC").Limit(pageSize).Offset(offset).Find(&sessions).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.SuccessWithPagination(c, sessions, page, pageSize, total)
}

func (h *AdminSessionHandler) GetSession(c *gin.Context) {
	id := c.Param("id")

	var session models.AdminSession
	query := h.db.Preload("AdminUser")
	if scope, ok := middleware.GetAdminScope(c); ok && !scope.IsSuperAdmin && scope.TenantID != nil {
		query = query.Joins("JOIN admin_users ON admin_users.id = admin_sessions.admin_user_id").
			Where("admin_users.tenant_id = ?", *scope.TenantID)
	}
	if err := query.First(&session, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.session.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, session)
}

func (h *AdminSessionHandler) DeactivateSession(c *gin.Context) {
	id := c.Param("id")

	var session models.AdminSession
	query := h.db
	if scope, ok := middleware.GetAdminScope(c); ok && !scope.IsSuperAdmin && scope.TenantID != nil {
		query = query.Joins("JOIN admin_users ON admin_users.id = admin_sessions.admin_user_id").
			Where("admin_users.tenant_id = ?", *scope.TenantID)
	}
	if err := query.First(&session, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.session.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Deactivate session
	session.IsActive = false
	if err := h.db.Save(&session).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

func (h *AdminSessionHandler) DeleteSession(c *gin.Context) {
	id := c.Param("id")

	var session models.AdminSession
	query := h.db
	if scope, ok := middleware.GetAdminScope(c); ok && !scope.IsSuperAdmin && scope.TenantID != nil {
		query = query.Joins("JOIN admin_users ON admin_users.id = admin_sessions.admin_user_id").
			Where("admin_users.tenant_id = ?", *scope.TenantID)
	}
	if err := query.First(&session, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.session.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Hard delete
	if err := h.db.Unscoped().Delete(&session).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

func (h *AdminSessionHandler) CleanupExpiredSessions(c *gin.Context) {
	if scope, ok := middleware.GetAdminScope(c); ok && !scope.IsSuperAdmin && scope.TenantID != nil {
		tenantAdminUsers := h.db.Model(&models.AdminUser{}).
			Select("id").
			Where("tenant_id = ?", *scope.TenantID)
		if err := h.db.Unscoped().
			Where("admin_user_id IN (?) AND expires_at < ?", tenantAdminUsers, time.Now()).
			Delete(&models.AdminSession{}).Error; err != nil {
			response.InternalServerError(c, h.t(c, "error.internal"), err)
			return
		}

		response.Ok(c)
		return
	}

	// Delete expired sessions
	if err := h.db.Unscoped().Where("expires_at < ?", time.Now()).Delete(&models.AdminSession{}).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

func (h *AdminSessionHandler) DeactivateUserSessions(c *gin.Context) {
	adminUserID := c.Param("adminUserId")

	if scope, ok := middleware.GetAdminScope(c); ok && !scope.IsSuperAdmin && scope.TenantID != nil {
		var adminUser models.AdminUser
		if err := h.db.Where("id = ? AND tenant_id = ?", adminUserID, *scope.TenantID).First(&adminUser).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				response.NotFoundError(c, h.t(c, "error.user.notFound"))
				return
			}
			response.InternalServerError(c, h.t(c, "error.internal"), err)
			return
		}
	}

	// Deactivate all sessions for the specified admin user
	if err := h.db.Model(&models.AdminSession{}).
		Where("admin_user_id = ? AND is_active = ?", adminUserID, true).
		Update("is_active", false).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}
