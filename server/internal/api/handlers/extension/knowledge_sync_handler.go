package extension

import (
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type KnowledgeSyncHandler struct {
	knowledge  services.CloudKnowledgeService
	translator *i18n.Manager
	AbstractHandler
}

func NewKnowledgeSyncHandler(service services.CloudKnowledgeService, translator *i18n.Manager) *KnowledgeSyncHandler {
	return &KnowledgeSyncHandler{knowledge: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

type knowledgeSyncPullQuery struct {
	Since string `form:"since"`
}

type knowledgeSyncPushPayload struct {
	Entries []struct {
		ID        string         `json:"id" binding:"required"`
		Payload   map[string]any `json:"payload"`
		UpdatedAt string         `json:"updatedAt" binding:"required"`
		Version   uint           `json:"version"`
		Deleted   bool           `json:"deleted"`
	} `json:"entries" binding:"required,dive"`
}

func (h *KnowledgeSyncHandler) Pull(c *gin.Context) {
	tenant, user := h.mustContext(c)
	if tenant == nil || user == nil {
		return
	}

	var query knowledgeSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	entries, err := h.knowledge.Pull(c.Request.Context(), tenant, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"entries": entries})
}

func (h *KnowledgeSyncHandler) Push(c *gin.Context) {
	tenant, user := h.mustContext(c)
	if tenant == nil || user == nil {
		return
	}

	var payload knowledgeSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudKnowledgeUpsert, 0, len(payload.Entries))
	for _, item := range payload.Entries {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudKnowledgeUpsert{
			ID:        item.ID,
			Payload:   item.Payload,
			UpdatedAt: updatedAt,
			Version:   item.Version,
			Deleted:   item.Deleted,
		})
	}

	result, err := h.knowledge.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

func (h *KnowledgeSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query knowledgeSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.knowledge.PullByUser(c.Request.Context(), user, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"entries": items})
}

func (h *KnowledgeSyncHandler) PushByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload knowledgeSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudKnowledgeUpsert, 0, len(payload.Entries))
	for _, item := range payload.Entries {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudKnowledgeUpsert{
			ID:        item.ID,
			Payload:   item.Payload,
			UpdatedAt: updatedAt,
			Version:   item.Version,
			Deleted:   item.Deleted,
		})
	}

	result, err := h.knowledge.PushByUser(c.Request.Context(), user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}
