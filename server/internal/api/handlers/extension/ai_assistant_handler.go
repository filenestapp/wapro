package extension

import (
	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AIAssistantHandler struct {
	aiService services.AIAssistantService
	translator *i18n.Manager
	AbstractHandler
}

func NewAIAssistantHandler(aiService services.AIAssistantService, translator *i18n.Manager) *AIAssistantHandler {
	return &AIAssistantHandler{
		aiService:   aiService,
		translator:  translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

// Analyze handles AI assistant analysis requests
func (h *AIAssistantHandler) Analyze(c *gin.Context) {
	var req services.AIAssistantAnalyzeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Call AI service
	result, err := h.aiService.AnalyzeAndDecide(c.Request.Context(), req)
	if err != nil {
		response.InternalServerError(c, "Failed to analyze with AI service", err)
		return
	}

	// Return success with AI decision
	response.Success(c, result)
}

// HealthCheck returns the health status of the AI assistant service
func (h *AIAssistantHandler) HealthCheck(c *gin.Context) {
	if err := h.aiService.HealthCheck(c.Request.Context()); err != nil {
		c.JSON(503, gin.H{
			"status":  "unhealthy",
			"service": "ai-assistant",
			"error":   err.Error(),
		})
		return
	}

	c.JSON(200, gin.H{
		"status":  "ok",
		"service": "ai-assistant",
		"version": "1.0.0",
	})
}
