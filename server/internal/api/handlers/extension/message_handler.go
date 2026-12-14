package extension

import (
	"errors"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type MessageHandler struct {
	messages   services.CloudMessageService
	translator *i18n.Manager
	AbstractHandler
}

func NewMessageHandler(service services.CloudMessageService, translator *i18n.Manager) *MessageHandler {
	return &MessageHandler{messages: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

type messageRequest struct {
	ID         string `json:"id"`
	Template   string `json:"template" binding:"required"`
	Subject    string `json:"subject"`
	Content    string `json:"content" binding:"required"`
	IsActive   *bool  `json:"isActive"`
	WorkflowID string `json:"workflowId"`
}

func (h *MessageHandler) List(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	messages, err := h.messages.ListTemplates(c.Request.Context(), tenant)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"messages": messages})
}

func (h *MessageHandler) Create(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var req messageRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	dto := h.requestToDTO(req)

	created, err := h.messages.UpsertTemplate(c.Request.Context(), tenant, nil, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *MessageHandler) Update(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	messageID := strings.TrimSpace(c.Param("messageId"))
	if messageID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req messageRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = messageID

	updated, err := h.messages.UpsertTemplate(c.Request.Context(), tenant, nil, dto)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrMessageMissingID):
			response.BadRequestError(c, h.t(c, "error.messages.missingId"))
		case errors.Is(err, services.ErrMessageInvalidInput):
			response.BadRequestError(c, h.t(c, "error.messages.invalidInput"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	if updated.ID == "" {
		response.NotFoundError(c, h.t(c, "error.notFound"))
		return
	}

	response.Success(c, updated)
}

func (h *MessageHandler) Delete(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	messageID := strings.TrimSpace(c.Param("messageId"))
	if messageID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	if err := h.messages.DeleteTemplate(c.Request.Context(), tenant, nil, messageID); err != nil {
		switch {
		case errors.Is(err, services.ErrMessageMissingID):
			response.NotFoundError(c, h.t(c, "error.messages.missingId"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Ok(c)
}

func (h *MessageHandler) ListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	messages, err := h.messages.ListTemplatesByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"messages": messages})
}

func (h *MessageHandler) CreateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req messageRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	dto := h.requestToDTO(req)

	created, err := h.messages.UpsertTemplateByUser(c.Request.Context(), user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *MessageHandler) UpdateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	messageID := strings.TrimSpace(c.Param("messageId"))
	if messageID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req messageRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = messageID

	updated, err := h.messages.UpsertTemplateByUser(c.Request.Context(), user, dto)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrMessageMissingID):
			response.BadRequestError(c, h.t(c, "error.messages.missingId"))
		case errors.Is(err, services.ErrMessageInvalidInput):
			response.BadRequestError(c, h.t(c, "error.messages.invalidInput"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	if updated.ID == "" {
		response.NotFoundError(c, h.t(c, "error.notFound"))
		return
	}

	response.Success(c, updated)
}

func (h *MessageHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	messageID := c.Param("messageId")
	if err := h.messages.DeleteTemplateByUser(c.Request.Context(), user, messageID); err != nil {
		switch {
		case errors.Is(err, services.ErrMessageMissingID):
			response.NotFoundError(c, h.t(c, "error.messages.missingId"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Ok(c)
}

func (h *MessageHandler) requestToDTO(req messageRequest) services.MessageTemplateInput {
	isActive := true
	if req.IsActive != nil {
		isActive = *req.IsActive
	}
	return services.MessageTemplateInput{
		ID:         req.ID,
		Template:   req.Template,
		Subject:    req.Subject,
		Content:    req.Content,
		IsActive:   isActive,
		WorkflowID: req.WorkflowID,
	}
}
