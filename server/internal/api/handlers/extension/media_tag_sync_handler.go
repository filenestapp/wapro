package extension

import (
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type MediaTagSyncHandler struct {
	service    services.CloudMediaTagService
	translator *i18n.Manager
	AbstractHandler
}

func NewMediaTagSyncHandler(service services.CloudMediaTagService, translator *i18n.Manager) *MediaTagSyncHandler {
	return &MediaTagSyncHandler{
		service:         service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

type mediaTagSyncPullQuery struct {
	Since string `form:"since"`
}

type mediaTagSyncPushPayload struct {
	Tags []struct {
		ID         string    `json:"id" binding:"required"`
		Name       string    `json:"name" binding:"required"`
		Color      *string   `json:"color"`
		UsageCount *int      `json:"usageCount"`
		UpdatedAt  string    `json:"updatedAt" binding:"required"`
		Version    uint      `json:"version"`
		Deleted    bool      `json:"deleted"`
	} `json:"tags" binding:"required,dive"`
}

func (h *MediaTagSyncHandler) Pull(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var query mediaTagSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.service.Pull(c.Request.Context(), tenant, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"tags": items})
}

func (h *MediaTagSyncHandler) Push(c *gin.Context) {
	tenant := h.mustTenant(c)
	user := h.mustUser(c)
	if tenant == nil || user == nil {
		return
	}

	var payload mediaTagSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudMediaTagUpsert, 0, len(payload.Tags))
	for _, item := range payload.Tags {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudMediaTagUpsert{
			ID:         item.ID,
			Name:       item.Name,
			Color:      item.Color,
			UsageCount: item.UsageCount,
			UpdatedAt:  updatedAt,
			Version:    item.Version,
			Deleted:    item.Deleted,
		})
	}

	result, err := h.service.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

// PullByUser is optimized for user-based queries (no tenant required)
func (h *MediaTagSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query mediaTagSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.service.ListMediaTagsByUserAndSince(c.Request.Context(), user, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"tags": items})
}

// PushByUser is optimized for user-based operations
func (h *MediaTagSyncHandler) PushByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload mediaTagSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudMediaTagUpsert, 0, len(payload.Tags))
	for _, item := range payload.Tags {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudMediaTagUpsert{
			ID:         item.ID,
			Name:       item.Name,
			Color:      item.Color,
			UsageCount: item.UsageCount,
			UpdatedAt:  updatedAt,
			Version:    item.Version,
			Deleted:    item.Deleted,
		})
	}

	// Create a tenant object from user info for the Push method
	tenant := &models.Tenant{BaseModel: models.BaseModel{ID: user.TenantID}}

	result, err := h.service.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

// Sync provides a simple sync method similar to custom tags
func (h *MediaTagSyncHandler) Sync(c *gin.Context) {
	tenant := h.mustTenant(c)
	user := h.mustUser(c)
	if tenant == nil || user == nil {
		return
	}

	var payload struct {
		Tags []services.CloudMediaTagDTO `json:"tags" binding:"required"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	result, err := h.service.Sync(c.Request.Context(), tenant, user, payload.Tags)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"tags": result})
}

// SyncByUser provides user-based sync (no tenant)
func (h *MediaTagSyncHandler) SyncByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload struct {
		Tags []services.CloudMediaTagDTO `json:"tags" binding:"required"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	result, err := h.service.Sync(c.Request.Context(), nil, user, payload.Tags)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"tags": result})
}