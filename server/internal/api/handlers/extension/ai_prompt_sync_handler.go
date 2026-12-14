package extension

import (
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AIPromptSyncHandler struct {
	prompts    services.CloudAIPromptService
	translator *i18n.Manager
	AbstractHandler
}

func NewAIPromptSyncHandler(service services.CloudAIPromptService, translator *i18n.Manager) *AIPromptSyncHandler {
	return &AIPromptSyncHandler{prompts: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

type aiPromptSyncPullQuery struct {
	Since string `form:"since"`
}

type aiPromptSyncPushPayload struct {
	Prompts []struct {
		ID        string         `json:"id" binding:"required"`
		Payload   map[string]any `json:"payload"`
		UpdatedAt string         `json:"updatedAt" binding:"required"`
		Version   uint           `json:"version"`
		Deleted   bool           `json:"deleted"`
	} `json:"prompts" binding:"required,dive"`
}

func (h *AIPromptSyncHandler) Pull(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var query aiPromptSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.prompts.Pull(c.Request.Context(), tenant, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"prompts": items})
}

func (h *AIPromptSyncHandler) Push(c *gin.Context) {
	tenant := h.mustTenant(c)
	user := h.mustUser(c)
	if tenant == nil || user == nil {
		return
	}

	var payload aiPromptSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudAIPromptUpsert, 0, len(payload.Prompts))
	for _, item := range payload.Prompts {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}

		// Extract fields from payload
		name, _ := item.Payload["name"].(string)
		content, _ := item.Payload["content"].(string)
		promptType, _ := item.Payload["type"].(string)
		description, _ := item.Payload["description"].(string)
		isBuiltIn, _ := item.Payload["isBuiltIn"].(bool)
		isActive, _ := item.Payload["isActive"].(bool)
		usageCount, _ := item.Payload["usageCount"].(int)

		upserts = append(upserts, services.CloudAIPromptUpsert{
			ID:          item.ID,
			Name:        name,
			Content:     content,
			Type:        promptType,
			Description: description,
			IsBuiltIn:   isBuiltIn,
			IsActive:    isActive,
			UsageCount:  usageCount,
			UpdatedAt:   updatedAt,
			Version:     item.Version,
			Deleted:     item.Deleted,
		})
	}

	result, err := h.prompts.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

// PullByUser is optimized for user-based queries (no tenant required)
func (h *AIPromptSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query aiPromptSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.prompts.ListAIPromptsByUserAndSince(c.Request.Context(), user, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"prompts": items})
}

// PushByUser is optimized for user-based operations
func (h *AIPromptSyncHandler) PushByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload aiPromptSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudAIPromptUpsert, 0, len(payload.Prompts))
	for _, item := range payload.Prompts {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}

		// Extract fields from payload
		name, _ := item.Payload["name"].(string)
		content, _ := item.Payload["content"].(string)
		promptType, _ := item.Payload["type"].(string)
		description, _ := item.Payload["description"].(string)
		isBuiltIn, _ := item.Payload["isBuiltIn"].(bool)
		isActive, _ := item.Payload["isActive"].(bool)
		usageCount, _ := item.Payload["usageCount"].(int)

		upserts = append(upserts, services.CloudAIPromptUpsert{
			ID:          item.ID,
			Name:        name,
			Content:     content,
			Type:        promptType,
			Description: description,
			IsBuiltIn:   isBuiltIn,
			IsActive:    isActive,
			UsageCount:  usageCount,
			UpdatedAt:   updatedAt,
			Version:     item.Version,
			Deleted:     item.Deleted,
		})
	}

	// Create a tenant object from user info for the Push method
	tenant := &models.Tenant{BaseModel: models.BaseModel{ID: user.TenantID}}

	result, err := h.prompts.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}
