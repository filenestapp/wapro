package extension

import (
	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type CustomTagSyncHandler struct {
	service    services.CloudCustomTagService
	translator *i18n.Manager
	AbstractHandler
}

func NewCustomTagSyncHandler(service services.CloudCustomTagService, translator *i18n.Manager) *CustomTagSyncHandler {
	return &CustomTagSyncHandler{
		service:         service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

type customTagSyncPayload struct {
	Tags []services.CloudCustomTagDTO `json:"tags" binding:"required"`
}

func (h *CustomTagSyncHandler) Sync(c *gin.Context) {
	tenant := h.mustTenant(c)
	user := h.mustUser(c)
	if tenant == nil || user == nil {
		return
	}

	var payload customTagSyncPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Sync tags with server
	result, err := h.service.Sync(c.Request.Context(), tenant, user, payload.Tags)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"tags": result})
}

func (h *CustomTagSyncHandler) SyncByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload customTagSyncPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Sync tags with server (user-based, no tenant)
	result, err := h.service.Sync(c.Request.Context(), nil, user, payload.Tags)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"tags": result})
}

func (h *CustomTagSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	// Pull tags from server (user-based, no tenant)
	result, err := h.service.ListByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"tags": result})
}
