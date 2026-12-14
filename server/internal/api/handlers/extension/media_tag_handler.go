package extension

import (
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type MediaTagHandler struct {
	service    services.CloudMediaTagService
	translator *i18n.Manager
	AbstractHandler
}

func NewMediaTagHandler(service services.CloudMediaTagService, translator *i18n.Manager) *MediaTagHandler {
	return &MediaTagHandler{
		service:         service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

type mediaTagPayload struct {
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	Color      string    `json:"color"`
	UsageCount int       `json:"usageCount"`
	Version    uint      `json:"version"`
	UpdatedAt  time.Time `json:"updatedAt"`
}

// For create operations where name is required
type mediaTagCreatePayload struct {
	ID         string    `json:"id" binding:"required"`
	Name       string    `json:"name" binding:"required"`
	Color      string    `json:"color"`
	UsageCount int       `json:"usageCount"`
	Version    uint      `json:"version"`
	UpdatedAt  time.Time `json:"updatedAt"`
}

func (h *MediaTagHandler) ListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	tags, err := h.service.ListByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"data": tags})
}

func (h *MediaTagHandler) CreateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload mediaTagCreatePayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	dto := services.CloudMediaTagDTO{
		ID:         payload.ID,
		Name:       payload.Name,
		Color:      payload.Color,
		UsageCount: payload.UsageCount,
		Version:    payload.Version,
		UpdatedAt:  payload.UpdatedAt,
		IsDeleted:  false,
	}

	if err := h.service.CreateByUser(c.Request.Context(), user, dto); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"data": dto})
}

func (h *MediaTagHandler) UpdateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	id := c.Param("tagId")
	if id == "" {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	var payload mediaTagPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	dto := services.CloudMediaTagDTO{
		ID:         id,
		Name:       payload.Name,
		Color:      payload.Color,
		UsageCount: payload.UsageCount,
		Version:    payload.Version,
		UpdatedAt:  payload.UpdatedAt,
		IsDeleted:  false,
	}

	if err := h.service.UpdateByUser(c.Request.Context(), user, dto); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"data": dto})
}

func (h *MediaTagHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	id := c.Param("tagId")
	if id == "" {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	if err := h.service.DeleteByUser(c.Request.Context(), user, id); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"message": "Media tag deleted successfully"})
}

func (h *MediaTagHandler) GetByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	id := c.Param("tagId")
	if id == "" {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	// Get all tags and find the specific one
	tags, err := h.service.ListByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	for _, tag := range tags {
		if tag.ID == id {
			response.Success(c, gin.H{"data": tag})
			return
		}
	}

	response.NotFoundError(c, h.t(c, "error.mediaTag.notFound"))
}

func (h *MediaTagHandler) UpsertByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload mediaTagPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	dto := services.CloudMediaTagDTO{
		ID:         payload.ID,
		Name:       payload.Name,
		Color:      payload.Color,
		UsageCount: payload.UsageCount,
		Version:    payload.Version,
		UpdatedAt:  payload.UpdatedAt,
		IsDeleted:  false,
	}

	// Try to update first, if not found, create
	err := h.service.UpdateByUser(c.Request.Context(), user, dto)
	if err != nil && err.Error() == "tag not found" {
		// Tag doesn't exist, create it
		if err := h.service.CreateByUser(c.Request.Context(), user, dto); err != nil {
			response.InternalServerError(c, h.t(c, "error.internal"), err)
			return
		}
	} else if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"data": dto})
}