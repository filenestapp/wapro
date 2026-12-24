package extension

import (
	"errors"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type CallLogHandler struct {
	callLogs   services.CloudCallLogService
	translator *i18n.Manager
	AbstractHandler
}

func NewCallLogHandler(service services.CloudCallLogService, translator *i18n.Manager) *CallLogHandler {
	return &CallLogHandler{
		callLogs:        service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

func (h *CallLogHandler) ListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	// Parse pagination parameters
	page := 1
	pageSize := 20
	if pageStr := c.Query("page"); pageStr != "" {
		if p, err := strconv.Atoi(pageStr); err == nil && p > 0 {
			page = p
		}
	}
	if sizeStr := c.Query("pageSize"); sizeStr != "" {
		if s, err := strconv.Atoi(sizeStr); err == nil && s > 0 && s <= 100 {
			pageSize = s
		}
	}

	// Parse search filter
	search := c.Query("search")

	// Parse type filter
	callType := c.Query("type")

	// Parse outcome filter
	outcome := c.Query("outcome")

	callLogs, err := h.callLogs.ListCallLogsByUser(c.Request.Context(), user, page, pageSize, search, callType, outcome)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, callLogs)
}

func (h *CallLogHandler) GetByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	callID := strings.TrimSpace(c.Param("callId"))
	if callID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	callLog, err := h.callLogs.GetCallLogByUser(c.Request.Context(), user, callID)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrCallLogNotFound):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, callLog)
}

func (h *CallLogHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	callID := strings.TrimSpace(c.Param("callId"))
	if callID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	if err := h.callLogs.DeleteCallLog(c.Request.Context(), user, callID); err != nil {
		switch {
		case errors.Is(err, services.ErrCallLogNotFound):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, gin.H{"message": "Call log deleted successfully"})
}
