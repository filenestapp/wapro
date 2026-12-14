package extension

import (
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// MessageSyncHandler coordinates message sync between client and cloud.
type MessageSyncHandler struct {
	messages   services.CloudMessageService
	translator *i18n.Manager
	AbstractHandler
}

func NewMessageSyncHandler(service services.CloudMessageService, translator *i18n.Manager) *MessageSyncHandler {
	return &MessageSyncHandler{messages: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

type messageSyncPullQuery struct {
	Since string `form:"since"`
}

type messageSyncPushPayload struct {
	Messages []struct {
		ID        string         `json:"id" binding:"required"`
		Payload   map[string]any `json:"payload"`
		UpdatedAt string         `json:"updatedAt" binding:"required"`
		Version   uint           `json:"version"`
		Deleted   bool           `json:"deleted"`
	} `json:"messages" binding:"required,dive"`
}

func (h *MessageSyncHandler) Pull(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query messageSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.messages.Pull(c.Request.Context(), tenant, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"messages": items})
}

func (h *MessageSyncHandler) Push(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload messageSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudMessageUpsert, 0, len(payload.Messages))
	for _, item := range payload.Messages {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudMessageUpsert{
			ID:        item.ID,
			Payload:   item.Payload,
			UpdatedAt: updatedAt,
			Version:   item.Version,
			Deleted:   item.Deleted,
		})
	}

	result, err := h.messages.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

func (h *MessageSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query messageSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.messages.PullByUser(c.Request.Context(), user, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"messages": items})
}

func (h *MessageSyncHandler) PushByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload messageSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudMessageUpsert, 0, len(payload.Messages))
	for _, item := range payload.Messages {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudMessageUpsert{
			ID:        item.ID,
			Payload:   item.Payload,
			UpdatedAt: updatedAt,
			Version:   item.Version,
			Deleted:   item.Deleted,
		})
	}

	result, err := h.messages.PushByUser(c.Request.Context(), user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}
