package admin

import (
	"strconv"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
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

type CreateKnowledgeRequest struct {
	TenantID uint     `json:"tenantId" binding:"required"`
	Title    string   `json:"title" binding:"required"`
	Answer   string   `json:"answer" binding:"required"`
	Tags     []string `json:"tags"`
}

type UpdateKnowledgeRequest struct {
	Title  string   `json:"title"`
	Answer string   `json:"answer"`
	Tags   []string `json:"tags"`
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

	tenantID, ok := requireScopedTenantID(c, strconv.FormatUint(uint64(req.TenantID), 10))
	if !ok {
		return
	}
	req.TenantID = tenantID

	// Check if tenant exists
	var tenant models.Tenant
	if err := h.db.First(&tenant, req.TenantID).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.BadRequestError(c, h.t(c, "error.tenant.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	entry := models.CloudKnowledgeEntry{
		TenantID: req.TenantID,
		Title:    req.Title,
		Answer:   req.Answer,
		// Tags:     req.Tags, // TODO: Need to handle JSON conversion
		Version:   1,
		IsDeleted: false,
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
	// if len(req.Tags) > 0 {
	//     entry.Tags = req.Tags // TODO: Need to handle JSON conversion
	// }

	// Increment version
	entry.Version++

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
	if err := h.db.Save(&entry).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}
