package extension

import (
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type TodoSyncHandler struct {
	todos      services.CloudTodoService
	translator *i18n.Manager
	AbstractHandler
}

func NewTodoSyncHandler(service services.CloudTodoService, translator *i18n.Manager) *TodoSyncHandler {
	return &TodoSyncHandler{todos: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

type todoSyncPullQuery struct {
	Since string `form:"since"`
}

type todoSyncPushPayload struct {
	Todos []struct {
		ID        string         `json:"id" binding:"required"`
		Payload   map[string]any `json:"payload"`
		UpdatedAt string         `json:"updatedAt" binding:"required"`
		Version   uint           `json:"version"`
		Deleted   bool           `json:"deleted"`
	} `json:"todos" binding:"required,dive"`
}

func (h *TodoSyncHandler) Pull(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var query todoSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.todos.Pull(c.Request.Context(), tenant, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"todos": items})
}

func (h *TodoSyncHandler) Push(c *gin.Context) {
	tenant := h.mustTenant(c)
	user := h.mustUser(c)
	if tenant == nil || user == nil {
		return
	}

	var payload todoSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudTodoUpsert, 0, len(payload.Todos))
	for _, item := range payload.Todos {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudTodoUpsert{
			ID:        item.ID,
			Payload:   item.Payload,
			UpdatedAt: updatedAt,
			Version:   item.Version,
			Deleted:   item.Deleted,
		})
	}

	result, err := h.todos.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

// PullByUser is optimized for user-based queries (no tenant required)
func (h *TodoSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query todoSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	// Taken before the query: the device continues from here, and a later write is in its next answer.
	serverTime := time.Now().UTC()
	items, err := h.todos.ListTodosByUserAndSince(c.Request.Context(), user, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"todos": items, "serverTime": serverTime})
}

// PushByUser is optimized for user-based operations
func (h *TodoSyncHandler) PushByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload todoSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudTodoUpsert, 0, len(payload.Todos))
	for _, item := range payload.Todos {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		upserts = append(upserts, services.CloudTodoUpsert{
			ID:        item.ID,
			Payload:   item.Payload,
			UpdatedAt: updatedAt,
			Version:   item.Version,
			Deleted:   item.Deleted,
		})
	}

	// Create a tenant object from user info for the Push method
	tenant := &models.Tenant{BaseModel: models.BaseModel{ID: user.TenantID}}

	result, err := h.todos.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}
