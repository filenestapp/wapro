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

// CallLogRequest represents a call log request body
type CallLogRequest struct {
	ID          string    `json:"id"`
	PhoneNumber string    `json:"phoneNumber"`
	Name        string    `json:"name"`
	Duration    int       `json:"duration"`
	Type        string    `json:"type"`        // incoming, outgoing, missed
	Outcome     string    `json:"outcome"`     // answered, missed, rejected
	Timestamp   string    `json:"timestamp"`
	Notes       string    `json:"notes"`
	ContactName string    `json:"contactName"`
}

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

func (h *CallLogHandler) List(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	callLogs, err := h.callLogs.ListCallLogs(c.Request.Context(), tenant)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"call_logs": callLogs})
}

func (h *CallLogHandler) Get(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	callID := strings.TrimSpace(c.Param("callId"))
	if callID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	callLog, err := h.callLogs.GetCallLog(c.Request.Context(), tenant, callID)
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

func (h *CallLogHandler) Create(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var req CallLogRequest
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

	created, err := h.callLogs.UpsertCallLog(c.Request.Context(), tenant, user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *CallLogHandler) Update(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	callID := strings.TrimSpace(c.Param("callId"))
	if callID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req CallLogRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = callID

	updated, err := h.callLogs.UpsertCallLog(c.Request.Context(), tenant, user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, updated)
}

func (h *CallLogHandler) Delete(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	callID := strings.TrimSpace(c.Param("callId"))
	if callID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	if err := h.callLogs.DeleteCallLog(c.Request.Context(), tenant, user, callID); err != nil {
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

func (h *CallLogHandler) CreateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req CallLogRequest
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

	created, err := h.callLogs.UpsertCallLog(c.Request.Context(), nil, user, dto) // tenant can be nil for user-scoped operations
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *CallLogHandler) UpdateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	callID := strings.TrimSpace(c.Param("callId"))
	if callID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req CallLogRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = callID

	updated, err := h.callLogs.UpsertCallLog(c.Request.Context(), nil, user, dto) // tenant can be nil for user-scoped operations
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, updated)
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

	if err := h.callLogs.DeleteCallLog(c.Request.Context(), nil, user, callID); err != nil { // tenant can be nil for user-scoped operations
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

func (h *CallLogHandler) requestToDTO(req CallLogRequest) services.CallLogInput {
	return services.CallLogInput{
		ID:          req.ID,
		PhoneNumber: req.PhoneNumber,
		Name:        req.Name,
		Duration:    req.Duration,
		Type:        req.Type,
		Outcome:     req.Outcome,
		Timestamp:   req.Timestamp,
		Notes:       req.Notes,
		ContactName: req.ContactName,
	}
}
