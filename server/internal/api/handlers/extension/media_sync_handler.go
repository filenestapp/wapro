package extension

import (
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type MediaSyncHandler struct {
	service    services.CloudMediaService
	translator *i18n.Manager
	AbstractHandler
}

func NewMediaSyncHandler(service services.CloudMediaService, translator *i18n.Manager) *MediaSyncHandler {
	return &MediaSyncHandler{
		service:         service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

type mediaSyncPullQuery struct {
	Since string `form:"since"`
}

type mediaSyncPushPayload struct {
	Media []struct {
		ID           string    `json:"id" binding:"required"`
		Name         string    `json:"name" binding:"required"`
		OriginalName string    `json:"originalName" binding:"required"`
		Type         string    `json:"type" binding:"required"`
		Size         int64     `json:"size" binding:"required"`
		Url          string    `json:"url" binding:"required"`
		LocalPath    *string   `json:"localPath"`
		MimeType     string    `json:"mimeType" binding:"required"`
		ChatId       *ChatId   `json:"chatId"`
		MessageId    *string   `json:"messageId"`
		Width        *int      `json:"width"`
		Height       *int      `json:"height"`
		Duration     *float64  `json:"duration"`
		Tags         []string  `json:"tags"`
		Description  *string   `json:"description"`
		UsedCount    int       `json:"usedCount"`
		ThumbnailUrl *string   `json:"thumbnailUrl"`
		Checksum     *string   `json:"checksum"`
		UpdatedAt    string    `json:"updatedAt" binding:"required"`
		Version      uint      `json:"version"`
		Deleted      bool      `json:"deleted"`
	} `json:"media" binding:"required,dive"`
}

func (h *MediaSyncHandler) Pull(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var query mediaSyncPullQuery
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

	response.Success(c, gin.H{"media": items})
}

func (h *MediaSyncHandler) Push(c *gin.Context) {
	tenant := h.mustTenant(c)
	user := h.mustUser(c)
	if tenant == nil || user == nil {
		return
	}

	var payload mediaSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudMediaUpsert, 0, len(payload.Media))
	for _, item := range payload.Media {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudMediaUpsert{
			ID:           item.ID,
			Name:         item.Name,
			OriginalName: item.OriginalName,
			Type:         item.Type,
			Size:         item.Size,
			Url:          item.Url,
			LocalPath:    item.LocalPath,
			MimeType:     item.MimeType,
			ChatId:       getChatIdFromPayload(item.ChatId),
			MessageId:    item.MessageId,
			Width:        item.Width,
			Height:       item.Height,
			Duration:     item.Duration,
			Tags:         item.Tags,
			Description:  item.Description,
			UsedCount:    item.UsedCount,
			ThumbnailUrl: item.ThumbnailUrl,
			Checksum:     item.Checksum,
			UpdatedAt:    updatedAt,
			Version:      item.Version,
			Deleted:      item.Deleted,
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
func (h *MediaSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query mediaSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.service.ListMediaByUserAndSince(c.Request.Context(), user, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"media": items})
}

// PushByUser is optimized for user-based operations
func (h *MediaSyncHandler) PushByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload mediaSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudMediaUpsert, 0, len(payload.Media))
	for _, item := range payload.Media {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudMediaUpsert{
			ID:           item.ID,
			Name:         item.Name,
			OriginalName: item.OriginalName,
			Type:         item.Type,
			Size:         item.Size,
			Url:          item.Url,
			LocalPath:    item.LocalPath,
			MimeType:     item.MimeType,
			ChatId:       getChatIdFromPayload(item.ChatId),
			MessageId:    item.MessageId,
			Width:        item.Width,
			Height:       item.Height,
			Duration:     item.Duration,
			Tags:         item.Tags,
			Description:  item.Description,
			UsedCount:    item.UsedCount,
			ThumbnailUrl: item.ThumbnailUrl,
			Checksum:     item.Checksum,
			UpdatedAt:    updatedAt,
			Version:      item.Version,
			Deleted:      item.Deleted,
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
func (h *MediaSyncHandler) Sync(c *gin.Context) {
	tenant := h.mustTenant(c)
	user := h.mustUser(c)
	if tenant == nil || user == nil {
		return
	}

	var payload struct {
		Media []services.CloudMediaDTO `json:"media" binding:"required"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	result, err := h.service.Sync(c.Request.Context(), tenant, user, payload.Media)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"media": result})
}

// SyncByUser provides user-based sync (no tenant)
func (h *MediaSyncHandler) SyncByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload struct {
		Media []services.CloudMediaDTO `json:"media" binding:"required"`
	}
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	result, err := h.service.Sync(c.Request.Context(), nil, user, payload.Media)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"media": result})
}

// ListByUser provides user-based list (no tenant)
func (h *MediaSyncHandler) ListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	result, err := h.service.ListByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"media": result})
}