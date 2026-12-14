package extension

import (
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AIAnalysisReportSyncHandler struct {
	reports    services.CloudAIAnalysisReportService
	translator *i18n.Manager
	AbstractHandler
}

func NewAIAnalysisReportSyncHandler(service services.CloudAIAnalysisReportService, translator *i18n.Manager) *AIAnalysisReportSyncHandler {
	return &AIAnalysisReportSyncHandler{reports: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

type aiAnalysisReportSyncPullQuery struct {
	Since string `form:"since"`
}

type aiAnalysisReportSyncPushPayload struct {
	Reports []struct {
		ID        string         `json:"id" binding:"required"`
		Payload   map[string]any `json:"payload"`
		UpdatedAt string         `json:"updatedAt" binding:"required"`
		Version   uint           `json:"version"`
		Deleted   bool           `json:"deleted"`
	} `json:"reports" binding:"required,dive"`
}

func (h *AIAnalysisReportSyncHandler) Pull(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var query aiAnalysisReportSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.reports.Pull(c.Request.Context(), tenant, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"reports": items})
}

func (h *AIAnalysisReportSyncHandler) Push(c *gin.Context) {
	tenant := h.mustTenant(c)
	user := h.mustUser(c)
	if tenant == nil || user == nil {
		return
	}

	var payload aiAnalysisReportSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudAIAnalysisReportUpsert, 0, len(payload.Reports))
	for _, item := range payload.Reports {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}

		// Extract fields from payload safely
		var title, description, promptID, promptName, promptType, status, errorMsg string
		var messageCount int
		var contacts []map[string]interface{}
		var results interface{}
		var contactDetails []interface{}

		if val, ok := item.Payload["title"].(string); ok {
			title = val
		}
		if val, ok := item.Payload["description"].(string); ok {
			description = val
		}
		if val, ok := item.Payload["promptId"].(string); ok {
			promptID = val
		}
		if val, ok := item.Payload["promptName"].(string); ok {
			promptName = val
		}
		if val, ok := item.Payload["promptType"].(string); ok {
			promptType = val
		}
		if val, ok := item.Payload["messageCount"].(int); ok {
			messageCount = val
		}
		if val, ok := item.Payload["status"].(string); ok {
			status = val
		}
		if val, ok := item.Payload["error"].(string); ok {
			errorMsg = val
		}
		if val, ok := item.Payload["contacts"].([]map[string]interface{}); ok {
			contacts = val
		}
		if val := item.Payload["results"]; val != nil {
			results = val
		}
		if val, ok := item.Payload["contactDetails"].([]interface{}); ok {
			contactDetails = val
		}

		upserts = append(upserts, services.CloudAIAnalysisReportUpsert{
			ID:             item.ID,
			Title:          title,
			Description:    description,
			PromptID:       promptID,
			PromptName:     promptName,
			PromptType:     promptType,
			Contacts:       contacts,
			MessageCount:   messageCount,
			Results:        results,
			ContactDetails: contactDetails,
			Status:         status,
			Error:          errorMsg,
			UpdatedAt:      updatedAt,
			Version:        item.Version,
			Deleted:        item.Deleted,
		})
	}

	result, err := h.reports.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

// PullByUser is optimized for user-based queries (no tenant required)
func (h *AIAnalysisReportSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query aiAnalysisReportSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.reports.ListAIAnalysisReportsByUserAndSince(c.Request.Context(), user, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"reports": items})
}

// PushByUser is optimized for user-based operations
func (h *AIAnalysisReportSyncHandler) PushByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload aiAnalysisReportSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudAIAnalysisReportUpsert, 0, len(payload.Reports))
	for _, item := range payload.Reports {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}

		// Extract fields from payload safely
		var title, description, promptID, promptName, promptType, status, errorMsg string
		var messageCount int
		var contacts []map[string]interface{}
		var results interface{}
		var contactDetails []interface{}

		if val, ok := item.Payload["title"].(string); ok {
			title = val
		}
		if val, ok := item.Payload["description"].(string); ok {
			description = val
		}
		if val, ok := item.Payload["promptId"].(string); ok {
			promptID = val
		}
		if val, ok := item.Payload["promptName"].(string); ok {
			promptName = val
		}
		if val, ok := item.Payload["promptType"].(string); ok {
			promptType = val
		}
		if val, ok := item.Payload["messageCount"].(int); ok {
			messageCount = val
		}
		if val, ok := item.Payload["status"].(string); ok {
			status = val
		}
		if val, ok := item.Payload["error"].(string); ok {
			errorMsg = val
		}
		if val, ok := item.Payload["contacts"].([]map[string]interface{}); ok {
			contacts = val
		}
		if val := item.Payload["results"]; val != nil {
			results = val
		}
		if val, ok := item.Payload["contactDetails"].([]interface{}); ok {
			contactDetails = val
		}

		upserts = append(upserts, services.CloudAIAnalysisReportUpsert{
			ID:             item.ID,
			Title:          title,
			Description:    description,
			PromptID:       promptID,
			PromptName:     promptName,
			PromptType:     promptType,
			Contacts:       contacts,
			MessageCount:   messageCount,
			Results:        results,
			ContactDetails: contactDetails,
			Status:         status,
			Error:          errorMsg,
			UpdatedAt:      updatedAt,
			Version:        item.Version,
			Deleted:        item.Deleted,
		})
	}

	// Create a tenant object from user info for the Push method
	tenant := &models.Tenant{BaseModel: models.BaseModel{ID: user.TenantID}}

	result, err := h.reports.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

func (h *AIAnalysisReportSyncHandler) mustTenant(c *gin.Context) *models.Tenant {
	tenantValue, tenantExists := c.Get(string(middleware.TenantContextKey))
	if !tenantExists {
		response.UnauthorizedError(c, h.t(c, "error.auth.invalidToken"))
		return nil
	}
	tenant, ok := tenantValue.(*models.Tenant)
	if !ok {
		response.UnauthorizedError(c, h.t(c, "error.auth.invalidToken"))
		return nil
	}
	return tenant
}

func (h *AIAnalysisReportSyncHandler) mustUser(c *gin.Context) *models.User {
	userValue, userExists := c.Get(string(middleware.UserContextKey))
	if !userExists {
		response.UnauthorizedError(c, h.t(c, "error.auth.invalidToken"))
		return nil
	}
	user, ok := userValue.(*models.User)
	if !ok {
		response.UnauthorizedError(c, h.t(c, "error.auth.invalidToken"))
		return nil
	}
	return user
}

func (h *AIAnalysisReportSyncHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
