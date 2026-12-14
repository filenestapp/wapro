package extension

import (
	"errors"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type KnowledgeHandler struct {
	knowledge  services.CloudKnowledgeService
	translator *i18n.Manager
	AbstractHandler
}

func NewKnowledgeHandler(service services.CloudKnowledgeService, translator *i18n.Manager) *KnowledgeHandler {
	return &KnowledgeHandler{knowledge: service, translator: translator, AbstractHandler: *NewAbstractHandler(translator)}
}

func (h *KnowledgeHandler) List(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	entries, err := h.knowledge.ListEntries(c.Request.Context(), tenant)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"entries": entries})
}

func (h *KnowledgeHandler) Create(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var req knowledgeRequest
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

	created, err := h.knowledge.UpsertEntry(c.Request.Context(), tenant, nil, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *KnowledgeHandler) Update(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	entryID := strings.TrimSpace(c.Param("entryId"))
	if entryID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req knowledgeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = entryID

	updated, err := h.knowledge.UpsertEntry(c.Request.Context(), tenant, nil, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if updated.ID == "" {
		response.NotFoundError(c, h.t(c, "error.notFound"))
		return
	}

	response.Success(c, updated)
}

func (h *KnowledgeHandler) Delete(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	entryID := strings.TrimSpace(c.Param("entryId"))
	if entryID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	if err := h.knowledge.DeleteEntry(c.Request.Context(), tenant, nil, entryID); err != nil {
		switch {
		case errors.Is(err, services.ErrKnowledgeMissingID):
			response.NotFoundError(c, h.t(c, "error.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, gin.H{"deleted": true})
}

type knowledgeRequest struct {
	ID         string    `json:"id"`
	Title      string    `json:"title" binding:"required"`
	Answer     string    `json:"answer" binding:"required"`
	AnswerType string    `json:"answerType"`
	WorkflowID string    `json:"workflowId"`
	Tags       []string  `json:"tags"`
	UpdatedAt  time.Time `json:"updatedAt"`
	Version    int       `json:"version"`
}

func (h *KnowledgeHandler) requestToDTO(req knowledgeRequest) services.KnowledgeEntryInput {
	return services.KnowledgeEntryInput{
		ID:         req.ID,
		Title:      req.Title,
		Answer:     req.Answer,
		AnswerType: req.AnswerType,
		WorkflowID: req.WorkflowID,
		Tags:       req.Tags,
		UpdatedAt:  req.UpdatedAt,
		Version:    req.Version,
	}
}

// User-based methods (optimized for extension use)
func (h *KnowledgeHandler) ListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	entries, err := h.knowledge.ListEntriesByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"entries": entries})
}

func (h *KnowledgeHandler) CreateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req knowledgeRequest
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

	created, err := h.knowledge.UpsertEntryByUser(c.Request.Context(), user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *KnowledgeHandler) UpdateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	entryID := strings.TrimSpace(c.Param("entryId"))
	if entryID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req knowledgeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	dto := h.requestToDTO(req)
	dto.ID = entryID

	updated, err := h.knowledge.UpsertEntryByUser(c.Request.Context(), user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if updated.ID == "" {
		response.NotFoundError(c, h.t(c, "error.notFound"))
		return
	}

	response.Success(c, updated)
}

func (h *KnowledgeHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	entryID := c.Param("entryId")
	if err := h.knowledge.DeleteEntryByUser(c.Request.Context(), user, entryID); err != nil {
		switch {
		case errors.Is(err, services.ErrKnowledgeMissingID):
			response.BadRequestError(c, h.t(c, "error.knowledge.missingId"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, gin.H{"deleted": true})
}
