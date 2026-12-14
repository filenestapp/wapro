package extension

import (
	"errors"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type TimeBasedReplyHandler struct {
	replies    services.CloudTimeBasedReplyService
	translator *i18n.Manager
	AbstractHandler
}

func NewTimeBasedReplyHandler(service services.CloudTimeBasedReplyService, translator *i18n.Manager) *TimeBasedReplyHandler {
	return &TimeBasedReplyHandler{replies: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

func (h *TimeBasedReplyHandler) List(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	replies, err := h.replies.ListEntries(c.Request.Context(), tenant)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"replies": replies})
}

func (h *TimeBasedReplyHandler) Create(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var req timeBasedReplyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	if strings.TrimSpace(req.ID) == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	input := h.requestToInput(req)
	input.ID = strings.TrimSpace(req.ID)

	user := h.mustUser(c)
	if user == nil {
		return
	}

	created, err := h.replies.UpsertEntry(c.Request.Context(), tenant, user, input)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *TimeBasedReplyHandler) Update(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	replyID := strings.TrimSpace(c.Param("replyId"))
	if replyID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req timeBasedReplyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	input := h.requestToInput(req)
	input.ID = replyID

	updated, err := h.replies.UpsertEntry(c.Request.Context(), tenant, user, input)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, updated)
}

func (h *TimeBasedReplyHandler) Delete(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	replyID := strings.TrimSpace(c.Param("replyId"))
	if replyID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	if err := h.replies.DeleteEntry(c.Request.Context(), tenant, user, replyID); err != nil {
		switch {
		case errors.Is(err, services.ErrTimeBasedReplyMissingID):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Ok(c)
}

func (h *TimeBasedReplyHandler) ListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	replies, err := h.replies.ListEntriesByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"replies": replies})
}

func (h *TimeBasedReplyHandler) CreateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req timeBasedReplyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	if strings.TrimSpace(req.ID) == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	input := h.requestToInput(req)
	input.ID = strings.TrimSpace(req.ID)

	created, err := h.replies.UpsertEntryByUser(c.Request.Context(), user, input)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *TimeBasedReplyHandler) UpdateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	replyID := strings.TrimSpace(c.Param("replyId"))
	if replyID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req timeBasedReplyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	input := h.requestToInput(req)
	input.ID = replyID

	updated, err := h.replies.UpsertEntryByUser(c.Request.Context(), user, input)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, updated)
}

func (h *TimeBasedReplyHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	replyID := strings.TrimSpace(c.Param("replyId"))
	if replyID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	if err := h.replies.DeleteEntryByUser(c.Request.Context(), user, replyID); err != nil {
		switch {
		case errors.Is(err, services.ErrTimeBasedReplyMissingID):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Ok(c)
}

func (h *TimeBasedReplyHandler) requestToInput(req timeBasedReplyRequest) services.TimeBasedReplyEntryInput {
	return services.TimeBasedReplyEntryInput{
		ID:         req.ID,
		Name:       req.Name,
		StartTime:  req.StartTime,
		EndTime:    req.EndTime,
		Message:    req.Message,
		DaysOfWeek: req.DaysOfWeek,
		Enabled:    req.Enabled,
		Version:    uint(req.Version),
	}
}

type timeBasedReplyRequest struct {
	ID         string `json:"id"`
	Name       string `json:"name" binding:"required"`
	StartTime  string `json:"startTime" binding:"required"`
	EndTime    string `json:"endTime" binding:"required"`
	Message    string `json:"message" binding:"required"`
	DaysOfWeek []int  `json:"daysOfWeek" binding:"required"`
	Enabled    bool   `json:"enabled"`
	Version    int    `json:"version"`
}
