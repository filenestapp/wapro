package extension

import (
	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// N8nWebhookHandler handles n8n webhook calls
type N8nWebhookHandler struct {
	service    services.N8nWebhookService
	translator *i18n.Manager
	AbstractHandler
}

// NewN8nWebhookHandler creates a new n8n webhook handler
func NewN8nWebhookHandler(service services.N8nWebhookService, translator *i18n.Manager) *N8nWebhookHandler {
	return &N8nWebhookHandler{
		service:         service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

// CallWebhookRequest represents the request payload for calling n8n webhook
type CallWebhookRequest struct {
	Payload interface{} `json:"payload" binding:"required"`
}

// CallWebhook handles POST /api/n8n/webhook
// It forwards the payload to configured n8n webhook
func (h *N8nWebhookHandler) CallWebhook(c *gin.Context) {
	var req CallWebhookRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Call n8n webhook
	result, err := h.service.Call(c.Request.Context(), req.Payload)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}
