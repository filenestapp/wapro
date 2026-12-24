package extension

import (
	"encoding/json"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type ActionSyncHandler struct {
	actions    services.CloudActionService
	translator *i18n.Manager
	AbstractHandler
}

func NewActionSyncHandler(service services.CloudActionService, translator *i18n.Manager) *ActionSyncHandler {
	return &ActionSyncHandler{actions: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

type actionSyncPullQuery struct {
	Since string `form:"since"`
}

type actionSyncPushPayload struct {
	Actions []json.RawMessage `json:"actions" binding:"required"`
}

// PullByUser is optimized for user-based queries (no tenant required)
func (h *ActionSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query actionSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.actions.PullByUser(c.Request.Context(), user, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"actions": items})
}

// PushByUser is optimized for user-based operations
func (h *ActionSyncHandler) PushByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload actionSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts, rejected := readSyncRecords[services.CloudActionUpsert](payload.Actions)
	result, err := h.actions.PushByUser(c.Request.Context(), user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	result.Rejected = append(result.Rejected, rejected...)

	response.Success(c, result)
}
