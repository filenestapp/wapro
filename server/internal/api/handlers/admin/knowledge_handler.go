package admin

import (
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminKnowledgeHandler struct {
	db         *gorm.DB
	translator *i18n.Manager
}

func NewAdminKnowledgeHandler(db *gorm.DB, translator *i18n.Manager) *AdminKnowledgeHandler {
	return &AdminKnowledgeHandler{
		db:         db,
		translator: translator,
	}
}

// syncedNow is the time of a change for devices, in the precision of the database.
func syncedNow() time.Time {
	return time.Now().UTC().Truncate(time.Millisecond)
}

type CreateKnowledgeRequest struct {
	// The WhatsApp user who gets the entry. It also decides the workspace.
	UserID uint     `json:"userId" binding:"required"`
	Title  string   `json:"title" binding:"required"`
	Answer string   `json:"answer" binding:"required"`
	Tags   []string `json:"tags"`
}

// UpdateKnowledgeRequest holds the fields to change. An empty tag list removes all tags, a missing one keeps them.
type UpdateKnowledgeRequest struct {
	Title  string    `json:"title"`
	Answer string    `json:"answer"`
	Tags   *[]string `json:"tags"`
}

// t translates a key using the locale from the context.
func (h *AdminKnowledgeHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}

func (h *AdminKnowledgeHandler) ListKnowledgeEntries(c *gin.Context) {
	pageStr := c.DefaultQuery("page", "1")
	pageSizeStr := c.DefaultQuery("pageSize", "20")
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	userID := c.Query("userId")

	page, _ := strconv.Atoi(pageStr)
	pageSize, _ := strconv.Atoi(pageSizeStr)

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	var entries []models.CloudKnowledgeEntry
	var total int64

	query := h.db.Model(&models.CloudKnowledgeEntry{}).Where("is_deleted = ?", false)
	if tenantID != nil {
		query = query.Where("tenant_id = ?", *tenantID)
	}
	if userID != "" {
		query = query.Where("user_id = ?", userID)
	}

	// Get total count
	if err := query.Count(&total).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Get paginated entries
	offset := (page - 1) * pageSize
	if err := query.Order("created_at DESC").Limit(pageSize).Offset(offset).Find(&entries).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.SuccessWithPagination(c, entries, page, pageSize, total)
}

func (h *AdminKnowledgeHandler) GetKnowledgeEntry(c *gin.Context) {
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}

	var entry models.CloudKnowledgeEntry
	if err := h.db.Where("is_deleted = ?", false).First(&entry, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.knowledge.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if !ensureTenantAccess(c, entry.TenantID) {
		return
	}

	response.Success(c, entry)
}

func (h *AdminKnowledgeHandler) CreateKnowledgeEntry(c *gin.Context) {
	var req CreateKnowledgeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	var user models.User
	err := h.db.First(&user, req.UserID).Error
	if err != nil && err != gorm.ErrRecordNotFound {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	if err != nil || !middleware.CanAdminAccessTenant(c, user.TenantID) {
		response.BadRequestError(c, h.t(c, "error.user.notFound"))
		return
	}

	entry := models.CloudKnowledgeEntry{
		TenantID:      user.TenantID,
		UserID:        user.ID,
		EntryID:       uuid.NewString(),
		Title:         req.Title,
		Answer:        req.Answer,
		Tags:          services.EncodeTags(req.Tags),
		AnswerType:    "text",
		Version:       1,
		DataUpdatedAt: syncedNow(),
		Source:        "admin",
	}

	if err := h.db.Create(&entry).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, entry)
}

func (h *AdminKnowledgeHandler) UpdateKnowledgeEntry(c *gin.Context) {
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}

	var entry models.CloudKnowledgeEntry
	if err := h.db.Where("is_deleted = ?", false).First(&entry, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.knowledge.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if !ensureTenantAccess(c, entry.TenantID) {
		return
	}

	var req UpdateKnowledgeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Update fields
	if req.Title != "" {
		entry.Title = req.Title
	}
	if req.Answer != "" {
		entry.Answer = req.Answer
	}
	if req.Tags != nil {
		entry.Tags = services.EncodeTags(*req.Tags)
	}

	// Devices take over a record with a newer time and version.
	entry.Version++
	entry.DataUpdatedAt = syncedNow()

	if err := h.db.Save(&entry).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, entry)
}

func (h *AdminKnowledgeHandler) DeleteKnowledgeEntry(c *gin.Context) {
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}

	var entry models.CloudKnowledgeEntry
	if err := h.db.Where("is_deleted = ?", false).First(&entry, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.knowledge.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if !ensureTenantAccess(c, entry.TenantID) {
		return
	}

	// Soft delete by setting is_deleted flag
	entry.IsDeleted = true
	entry.Version++
	entry.DataUpdatedAt = syncedNow()
	if err := h.db.Save(&entry).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}
