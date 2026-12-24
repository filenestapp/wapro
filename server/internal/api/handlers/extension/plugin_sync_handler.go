package extension

import (
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type PluginSyncHandler struct {
	plugins    services.CloudPluginService
	translator *i18n.Manager
	AbstractHandler
}

func NewPluginSyncHandler(service services.CloudPluginService, translator *i18n.Manager) *PluginSyncHandler {
	return &PluginSyncHandler{plugins: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

type pluginSyncPullQuery struct {
	Since string `form:"since"`
}

type pluginSyncPushPayload struct {
	Plugins []struct {
		ID           string `json:"id" binding:"required"`
		Name         string `json:"name" binding:"required"`
		Icon         string `json:"icon" binding:"required"`
		ActionID     string `json:"actionId" binding:"required,max=40"`
		SyncActionID string `json:"syncActionId" binding:"max=40"`
		Scope        string `json:"scope" binding:"required"`
		Position     string `json:"position" binding:"required"`
		Enabled      bool   `json:"enabled"`
		UpdatedAt    string `json:"updatedAt"`
		Version      uint   `json:"version"`
		Deleted      bool   `json:"deleted"`
	} `json:"plugins" binding:"required,dive"`
}

func (h *PluginSyncHandler) Pull(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var query pluginSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.plugins.Pull(c.Request.Context(), tenant, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"plugins": items})
}

func (h *PluginSyncHandler) Push(c *gin.Context) {
	tenant := h.mustTenant(c)
	user := h.mustUser(c)
	if tenant == nil || user == nil {
		return
	}

	var payload pluginSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudPluginUpsert, 0, len(payload.Plugins))
	for _, item := range payload.Plugins {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudPluginUpsert{
			ID:           item.ID,
			Name:         item.Name,
			Icon:         item.Icon,
			ActionID:     item.ActionID,
			SyncActionID: item.SyncActionID,
			Scope:        item.Scope,
			Position:     item.Position,
			Enabled:      item.Enabled,
			UpdatedAt:    updatedAt,
			Version:      item.Version,
			Deleted:      item.Deleted,
		})
	}

	result, err := h.plugins.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

// PullByUser is optimized for user-based queries (no tenant required)
func (h *PluginSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query pluginSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.plugins.PullByUser(c.Request.Context(), user, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"plugins": items})
}

// PushByUser is optimized for user-based operations
func (h *PluginSyncHandler) PushByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload pluginSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudPluginUpsert, 0, len(payload.Plugins))
	for _, item := range payload.Plugins {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}

		upserts = append(upserts, services.CloudPluginUpsert{
			ID:           item.ID,
			Name:         item.Name,
			Icon:         item.Icon,
			ActionID:     item.ActionID,
			SyncActionID: item.SyncActionID,
			Scope:        item.Scope,
			Position:     item.Position,
			Enabled:      item.Enabled,
			UpdatedAt:    updatedAt,
			Version:      item.Version,
			Deleted:      item.Deleted,
		})
	}

	result, err := h.plugins.PushByUser(c.Request.Context(), user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}
