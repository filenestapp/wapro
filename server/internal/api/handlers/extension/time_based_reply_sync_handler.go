package extension

import (
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type TimeBasedReplySyncHandler struct {
	replies    services.CloudTimeBasedReplyService
	translator *i18n.Manager
	AbstractHandler
}

func NewTimeBasedReplySyncHandler(service services.CloudTimeBasedReplyService, translator *i18n.Manager) *TimeBasedReplySyncHandler {
	return &TimeBasedReplySyncHandler{replies: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

type timeBasedReplySyncPullQuery struct {
	Since string `form:"since"`
}

type timeBasedReplySyncPushPayload struct {
	Replies []struct {
		ID        string         `json:"id" binding:"required"`
		Payload   map[string]any `json:"payload"`
		UpdatedAt string         `json:"updatedAt" binding:"required"`
		Version   uint           `json:"version"`
		Deleted   bool           `json:"deleted"`
	} `json:"replies" binding:"required,dive"`
}

func (h *TimeBasedReplySyncHandler) Pull(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var query timeBasedReplySyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.replies.Pull(c.Request.Context(), tenant, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"replies": items})
}

func (h *TimeBasedReplySyncHandler) Push(c *gin.Context) {
	tenant := h.mustTenant(c)
	user := h.mustUser(c)
	if tenant == nil || user == nil {
		return
	}

	var payload timeBasedReplySyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudTimeBasedReplyUpsert, 0, len(payload.Replies))
	for _, item := range payload.Replies {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudTimeBasedReplyUpsert{
			ID:        item.ID,
			Payload:   item.Payload,
			UpdatedAt: updatedAt,
			Version:   item.Version,
			Deleted:   item.Deleted,
		})
	}

	result, err := h.replies.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

// PullByUser is optimized for user-based queries (no tenant required)
func (h *TimeBasedReplySyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query timeBasedReplySyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.replies.PullByUser(c.Request.Context(), user, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"replies": items})
}

// PushByUser is optimized for user-based operations
func (h *TimeBasedReplySyncHandler) PushByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload timeBasedReplySyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudTimeBasedReplyUpsert, 0, len(payload.Replies))
	for _, item := range payload.Replies {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudTimeBasedReplyUpsert{
			ID:        item.ID,
			Payload:   item.Payload,
			UpdatedAt: updatedAt,
			Version:   item.Version,
			Deleted:   item.Deleted,
		})
	}

	result, err := h.replies.PushByUser(c.Request.Context(), user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}
