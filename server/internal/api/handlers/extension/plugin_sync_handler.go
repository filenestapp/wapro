package extension

import (
	"encoding/json"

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
	Plugins []json.RawMessage `json:"plugins" binding:"required"`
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

	upserts, rejected := readSyncRecords[services.CloudPluginUpsert](payload.Plugins)
	result, err := h.plugins.PushByUser(c.Request.Context(), user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	result.Rejected = append(result.Rejected, rejected...)

	response.Success(c, result)
}
