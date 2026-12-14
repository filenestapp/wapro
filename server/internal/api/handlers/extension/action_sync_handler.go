package extension

import (
	"time"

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
	Actions []struct {
		ID          string `json:"id" binding:"required"`
		Name        string `json:"name" binding:"required"`
		Action      string `json:"action"`
		Checked     int    `json:"checked"`
		Icon        string `json:"icon" binding:"required"`
		Label       string `json:"label" binding:"required"`
		Description string `json:"description" binding:"required"`
		Priority    int    `json:"priority"`
		IsDefault   bool   `json:"isDefault"`
		UpdatedAt   string `json:"updatedAt"`
		Version     uint   `json:"version"`
		Deleted     bool   `json:"deleted"`
	} `json:"actions" binding:"required,dive"`
}

func (h *ActionSyncHandler) Pull(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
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

	items, err := h.actions.Pull(c.Request.Context(), tenant, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"actions": items})
}

func (h *ActionSyncHandler) Push(c *gin.Context) {
	tenant := h.mustTenant(c)
	user := h.mustUser(c)
	if tenant == nil || user == nil {
		return
	}

	var payload actionSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudActionUpsert, 0, len(payload.Actions))
	for _, item := range payload.Actions {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudActionUpsert{
			ID:          item.ID,
			Name:        item.Name,
			Action:      item.Action,
			Checked:     item.Checked,
			Icon:        item.Icon,
			Label:       item.Label,
			Description: item.Description,
			IsDefault:   item.IsDefault,
			Priority:    item.Priority,
			UpdatedAt:   updatedAt,
			Version:     item.Version,
			Deleted:     item.Deleted,
		})
	}

	result, err := h.actions.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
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

	upserts := make([]services.CloudActionUpsert, 0, len(payload.Actions))
	for _, item := range payload.Actions {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}

		// // Extract payload fields with default values
		// name := item.Name
		// action := item.Action
		// checked := item.Checked
		// icon := item.Icon
		// label := item.Label
		// description := item.Description
		// isDefault := item.IsDefault
		// priority := item.Priority

		upserts = append(upserts, services.CloudActionUpsert{
			ID:          item.ID,
			Name:        item.Name,
			Action:      item.Action,
			Checked:     item.Checked,
			Icon:        item.Icon,
			Label:       item.Label,
			Description: item.Description,
			IsDefault:   item.IsDefault,
			Priority:    item.Priority,
			UpdatedAt:   updatedAt,
			Version:     item.Version,
			Deleted:     item.Deleted,
		})
	}

	result, err := h.actions.PushByUser(c.Request.Context(), user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}
