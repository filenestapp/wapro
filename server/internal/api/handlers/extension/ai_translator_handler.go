package extension

import (
	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AITranslatorHandler struct {
	service    services.AITranslatorService
	translator *i18n.Manager
	AbstractHandler
}

func NewAITranslatorHandler(service services.AITranslatorService, translator *i18n.Manager) *AITranslatorHandler {
	return &AITranslatorHandler{
		service:         service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

type TranslateRequest struct {
	Text           string `json:"text" binding:"required"`
	TargetLanguage string `json:"targetLanguage" binding:"required"`
}

type TranslateChatRequest struct {
	ChatContent    interface{} `json:"chatContent"`
	Text           string      `json:"text" binding:"required"`
	TargetLanguage string      `json:"targetLanguage" binding:"required"`
}

type GenerateSmartRepliesRequest struct {
	Messages       interface{} `json:"messages" binding:"required"`
	OutputLanguage string      `json:"outputLanguage"`
}

type FunctionClickRequest struct {
	MessageText string `json:"messageText" binding:"required"`
	Function    string `json:"function" binding:"required"`
}

type GenerateTextVariationsRequest struct {
	Text  string `json:"text" binding:"required"`
	Count int    `json:"count"`
}

type TranslateResponse struct {
	Success bool                   `json:"success"`
	Data    map[string]interface{} `json:"data,omitempty"`
	Message string                 `json:"message,omitempty"`
}

// Translate handles simple text translation
func (h *AITranslatorHandler) Translate(c *gin.Context) {
	var req TranslateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	result, err := h.service.Translate(c.Request.Context(), req.Text, req.TargetLanguage, "", 0)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

// TranslateChat handles chat translation with context
func (h *AITranslatorHandler) TranslateChat(c *gin.Context) {
	var req TranslateChatRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	result, err := h.service.TranslateChat(c.Request.Context(), req.ChatContent, req.Text, req.TargetLanguage)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

// GenerateSmartReplies handles smart reply generation
func (h *AITranslatorHandler) GenerateSmartReplies(c *gin.Context) {
	var req GenerateSmartRepliesRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Default to English if not specified
	outputLanguage := req.OutputLanguage
	if outputLanguage == "" {
		outputLanguage = "en"
	}

	result, err := h.service.GenerateChatReplies(c.Request.Context(), req.Messages, outputLanguage)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

// FunctionClick handles AI function execution based on message context
func (h *AITranslatorHandler) FunctionClick(c *gin.Context) {
	var req FunctionClickRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	result, err := h.service.FunctionClick(c.Request.Context(), req.MessageText, req.Function)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

// GenerateTextVariations handles text variation generation
func (h *AITranslatorHandler) GenerateTextVariations(c *gin.Context) {
	var req GenerateTextVariationsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Default count to 3 if not specified
	count := req.Count
	if count <= 0 {
		count = 3
	}

	result, err := h.service.GenerateTextVariations(c.Request.Context(), req.Text, count)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}
