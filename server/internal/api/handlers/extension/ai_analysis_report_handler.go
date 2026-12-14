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

type AIAnalysisReportHandler struct {
	reports    services.CloudAIAnalysisReportService
	translator *i18n.Manager
	AbstractHandler
}

func NewAIAnalysisReportHandler(service services.CloudAIAnalysisReportService, translator *i18n.Manager) *AIAnalysisReportHandler {
	return &AIAnalysisReportHandler{reports: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

func (h *AIAnalysisReportHandler) List(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	limit := 0
	if limitStr := c.Query("limit"); limitStr != "" {
		if parsed, err := strconv.Atoi(limitStr); err == nil && parsed > 0 {
			limit = parsed
		}
	}

	reports, err := h.reports.ListAIAnalysisReports(c.Request.Context(), tenant, limit)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"reports": reports})
}

func (h *AIAnalysisReportHandler) Get(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	reportID := strings.TrimSpace(c.Param("reportId"))
	if reportID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	report, err := h.reports.GetAIAnalysisReport(c.Request.Context(), tenant, reportID)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrAIAnalysisReportNotFound):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, report)
}

func (h *AIAnalysisReportHandler) Create(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var req aiAnalysisReportRequest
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

	created, err := h.reports.UpsertAIAnalysisReport(c.Request.Context(), tenant, user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *AIAnalysisReportHandler) Update(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	reportID := strings.TrimSpace(c.Param("reportId"))
	if reportID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req aiAnalysisReportRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = reportID

	updated, err := h.reports.UpsertAIAnalysisReport(c.Request.Context(), tenant, user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, updated)
}

func (h *AIAnalysisReportHandler) Delete(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	reportID := strings.TrimSpace(c.Param("reportId"))
	if reportID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	if err := h.reports.DeleteAIAnalysisReport(c.Request.Context(), tenant, user, reportID); err != nil {
		switch {
		case errors.Is(err, services.ErrAIAnalysisReportNotFound):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Ok(c)
}

func (h *AIAnalysisReportHandler) ListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	limit := 0
	if limitStr := c.Query("limit"); limitStr != "" {
		if parsed, err := strconv.Atoi(limitStr); err == nil && parsed > 0 {
			limit = parsed
		}
	}

	reports, err := h.reports.ListAIAnalysisReportsByUser(c.Request.Context(), user, limit)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"reports": reports})
}

func (h *AIAnalysisReportHandler) GetByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	reportID := strings.TrimSpace(c.Param("reportId"))
	if reportID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	report, err := h.reports.GetAIAnalysisReportByUser(c.Request.Context(), user, reportID)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrAIAnalysisReportNotFound):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, report)
}

func (h *AIAnalysisReportHandler) CreateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req aiAnalysisReportRequest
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

	created, err := h.reports.UpsertAIAnalysisReportByUser(c.Request.Context(), user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *AIAnalysisReportHandler) UpdateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	reportID := strings.TrimSpace(c.Param("reportId"))
	if reportID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req aiAnalysisReportRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = reportID

	updated, err := h.reports.UpsertAIAnalysisReportByUser(c.Request.Context(), user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, updated)
}

func (h *AIAnalysisReportHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	reportID := strings.TrimSpace(c.Param("reportId"))
	if reportID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	if err := h.reports.DeleteAIAnalysisReportByUser(c.Request.Context(), user, reportID); err != nil {
		switch {
		case errors.Is(err, services.ErrAIAnalysisReportNotFound):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Ok(c)
}

func (h *AIAnalysisReportHandler) requestToDTO(req aiAnalysisReportRequest) services.AIAnalysisReportInput {
	return services.AIAnalysisReportInput{
		ID:              req.ID,
		Title:           req.Title,
		Description:     req.Description,
		PromptID:        req.PromptID,
		PromptName:      req.PromptName,
		PromptType:      req.PromptType,
		Contacts:        req.Contacts,
		MessageCount:    req.MessageCount,
		Results:         req.Results,
		ContactDetails:  req.ContactDetails,
		MarkdownContent: req.MarkdownContent,
		Status:          req.Status,
		Error:           req.Error,
		Version:         req.Version,
	}
}

type aiAnalysisReportRequest struct {
	ID              string                   `json:"id"`
	Title           string                   `json:"title" binding:"required"`
	Description     string                   `json:"description"`
	PromptID        string                   `json:"promptId" binding:"required"`
	PromptName      string                   `json:"promptName" binding:"required"`
	PromptType      string                   `json:"promptType" binding:"required"`
	Contacts        []map[string]interface{} `json:"contacts" binding:"required"`
	MessageCount    int                      `json:"messageCount" binding:"required"`
	Results         interface{}              `json:"results"`
	ContactDetails  []interface{}            `json:"contactDetails"`
	MarkdownContent string                   `json:"markdownContent"`
	Status          string                   `json:"status"`
	Error           string                   `json:"error"`
	Version         uint                     `json:"version"`
}
