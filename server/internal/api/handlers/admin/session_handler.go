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

// scoped limits a query on admin sessions to the administrators in scope.
func (h *AdminSessionHandler) scoped(c *gin.Context, query *gorm.DB) *gorm.DB {
	if scope, ok := middleware.GetAdminScope(c); ok && scope.IsSuperAdmin {
		return query
	}
	return query.Where("admin_user_id IN (?)",
		middleware.ApplyAdminTenantScope(c, h.db.Model(&models.AdminUser{}).Select("id"), "tenant_id"))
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

	query := h.scoped(c, h.db.Model(&models.AdminSession{}).Preload("AdminUser"))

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
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}

	var session models.AdminSession
	query := h.scoped(c, h.db.Preload("AdminUser"))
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
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}

	var session models.AdminSession
	query := h.scoped(c, h.db)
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
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}

	var session models.AdminSession
	query := h.scoped(c, h.db)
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
	if err := h.scoped(c, h.db.Unscoped()).
		Where("expires_at < ?", time.Now()).
		Delete(&models.AdminSession{}).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

func (h *AdminSessionHandler) DeactivateUserSessions(c *gin.Context) {
	adminUserID := c.Param("adminUserId")

	var adminUser models.AdminUser
	if err := middleware.ApplyAdminTenantScope(c, h.db, "tenant_id").Where("id = ?", adminUserID).First(&adminUser).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.user.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Deactivate all sessions for the specified admin user
	if err := h.db.Model(&models.AdminSession{}).
		Where("admin_user_id = ? AND is_active = ?", adminUser.ID, true).
		Update("is_active", false).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}
