package extension

import (
	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type PromptExecutorHandler struct {
	service    services.PromptExecutorService
	translator *i18n.Manager
	AbstractHandler
}

func NewPromptExecutorHandler(service services.PromptExecutorService, translator *i18n.Manager) *PromptExecutorHandler {
	return &PromptExecutorHandler{
		service:         service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

// ExecutePromptRequest represents the request body from workflowService
// Matches the exact format sent by workflowService.ts lines 100-105
type ExecutePromptRequest struct {
	// Workflow context fields (from context parameter)
	IncomingMessage interface{}              `json:"incomingMessage"` // Can be ChatMessage object or string
	ChatId          string                   `json:"chatId"`
	MessageId       string                   `json:"messageId,omitempty"`
	MessageText     string                   `json:"messageText,omitempty"`
	ContextMessages []map[string]interface{} `json:"contextMessages,omitempty"`

	// Additional info fields (from workflowService)
	ContactInfo map[string]interface{} `json:"contactInfo"`
	CurrentUser map[string]interface{} `json:"currentUser"`
	Author      map[string]interface{} `json:"author,omitempty"`
	Timestamp   int64                  `json:"timestamp"`

	// Additional context fields
	From string `json:"from,omitempty"`
	To   string `json:"to,omitempty"`
	Type string `json:"type,omitempty"`
	Body string `json:"body,omitempty"`

	// Allow any additional fields from context expansion
	AdditionalData map[string]interface{} `json:"-"`
}

type ListPromptsResponse struct {
	Success bool                     `json:"success"`
	Data    []map[string]interface{} `json:"data"`
	Message string                   `json:"message,omitempty"`
}

type GetPromptResponse struct {
	Success bool        `json:"success"`
	Data    interface{} `json:"data,omitempty"`
	Message string      `json:"message,omitempty"`
}

// ExecutePrompt executes a prompt by name with provided data
// URL: POST /api/user/ai/execute/:promptName
//
// This endpoint supports flexible request formats - each Prompt can define its own expected data structure
// The Handler receives raw JSON data and passes it to the Prompt for parameter extraction and validation
func (h *PromptExecutorHandler) ExecutePrompt(c *gin.Context) {
	defer logRequestAndResponse(c, "ExecutePrompt")()

	promptName := c.Param("promptName")
	if promptName == "" {
		response.BadRequestError(c, "promptName is required in URL path")
		return
	}

	// Bind directly to map to support flexible data formats
	// Each Prompt will validate and process its own expected structure through BuildPromptData
	var requestData map[string]interface{}
	if err := c.ShouldBindJSON(&requestData); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Pass raw request data to service - no preprocessing or conversion
	// Each Prompt's BuildPromptData method will handle its own parameter extraction logic
	result, err := h.service.ExecutePrompt(c.Request.Context(), promptName, requestData)
	if err != nil {
		// Check if this is a "no data found" error
		errMsg := err.Error()
		if len(errMsg) > 9 && errMsg[:9] == "no_data: " {
			c.JSON(200, map[string]interface{}{
				"success": false,
				"data":    nil,
				"message": errMsg[9:],
			})
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, result)
}

// ListPrompts returns all available prompts
// URL: GET /api/user/ai/execute
func (h *PromptExecutorHandler) ListPrompts(c *gin.Context) {
	prompts, err := h.service.ListPrompts(c.Request.Context())
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	result := ListPromptsResponse{
		Success: true,
		Data:    prompts,
	}

	response.Success(c, result)
}

// GetPrompt returns details of a specific prompt
// URL: GET /api/user/ai/execute/:promptName
func (h *PromptExecutorHandler) GetPrompt(c *gin.Context) {
	promptName := c.Param("promptName")
	if promptName == "" {
		response.BadRequestError(c, "promptName is required in URL path")
		return
	}

	prompt, err := h.service.GetPrompt(c.Request.Context(), promptName)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	result := GetPromptResponse{
		Success: true,
		Data:    prompt,
	}

	response.Success(c, result)
}
