package extension

import (
	"errors"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AIPromptHandler struct {
	prompts    services.CloudAIPromptService
	translator *i18n.Manager
	AbstractHandler
}

func NewAIPromptHandler(service services.CloudAIPromptService, translator *i18n.Manager) *AIPromptHandler {
	return &AIPromptHandler{prompts: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

func (h *AIPromptHandler) List(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	includeInactive := c.Query("includeInactive") == "true"

	prompts, err := h.prompts.ListAIPrompts(c.Request.Context(), tenant, includeInactive)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"prompts": prompts})
}

func (h *AIPromptHandler) Get(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	promptID := strings.TrimSpace(c.Param("promptId"))
	if promptID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	prompt, err := h.prompts.GetAIPrompt(c.Request.Context(), tenant, promptID)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrAIPromptNotFound):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, prompt)
}

func (h *AIPromptHandler) Create(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var req aiPromptRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	if strings.TrimSpace(req.ID) == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = strings.TrimSpace(req.ID)

	user := h.mustUser(c)
	if user == nil {
		return
	}

	created, err := h.prompts.UpsertAIPrompt(c.Request.Context(), tenant, user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *AIPromptHandler) Update(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	promptID := strings.TrimSpace(c.Param("promptId"))
	if promptID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req aiPromptRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = promptID

	updated, err := h.prompts.UpsertAIPrompt(c.Request.Context(), tenant, user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, updated)
}

func (h *AIPromptHandler) Delete(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	promptID := strings.TrimSpace(c.Param("promptId"))
	if promptID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	if err := h.prompts.DeleteAIPrompt(c.Request.Context(), tenant, user, promptID); err != nil {
		switch {
		case errors.Is(err, services.ErrAIPromptNotFound):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Ok(c)
}

func (h *AIPromptHandler) ListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	includeInactive := c.Query("includeInactive") == "true"

	prompts, err := h.prompts.ListAIPromptsByUser(c.Request.Context(), user, includeInactive)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"prompts": prompts})
}

func (h *AIPromptHandler) GetByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	promptID := strings.TrimSpace(c.Param("promptId"))
	if promptID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	prompt, err := h.prompts.GetAIPromptByUser(c.Request.Context(), user, promptID)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrAIPromptNotFound):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, prompt)
}

func (h *AIPromptHandler) CreateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req aiPromptRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	if strings.TrimSpace(req.ID) == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = strings.TrimSpace(req.ID)

	created, err := h.prompts.UpsertAIPromptByUser(c.Request.Context(), user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *AIPromptHandler) UpdateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	promptID := strings.TrimSpace(c.Param("promptId"))
	if promptID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req aiPromptRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = promptID

	updated, err := h.prompts.UpsertAIPromptByUser(c.Request.Context(), user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, updated)
}

func (h *AIPromptHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	promptID := strings.TrimSpace(c.Param("promptId"))
	if promptID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	if err := h.prompts.DeleteAIPromptByUser(c.Request.Context(), user, promptID); err != nil {
		switch {
		case errors.Is(err, services.ErrAIPromptNotFound):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Ok(c)
}

func (h *AIPromptHandler) requestToDTO(req aiPromptRequest) services.AIPromptInput {
	return services.AIPromptInput{
		ID:          req.ID,
		Name:        req.Name,
		Content:     req.Content,
		Type:        req.Type,
		Description: req.Description,
		IsBuiltIn:   req.IsBuiltIn,
		IsActive:    req.IsActive,
		Version:     req.Version,
	}
}

type aiPromptRequest struct {
	ID          string `json:"id"`
	Name        string `json:"name" binding:"required"`
	Content     string `json:"content" binding:"required"`
	Type        string `json:"type" binding:"required"`
	Description string `json:"description"`
	IsBuiltIn   bool   `json:"isBuiltIn"`
	IsActive    bool   `json:"isActive"`
	Version     uint   `json:"version"`
}
