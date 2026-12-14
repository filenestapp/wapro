package extension

import (
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type CustomTagHandler struct {
	service    services.CloudCustomTagService
	translator *i18n.Manager
	AbstractHandler
}

func NewCustomTagHandler(service services.CloudCustomTagService, translator *i18n.Manager) *CustomTagHandler {
	return &CustomTagHandler{
		service:         service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

type customTagPayload struct {
	ID        string    `json:"id"`
	Name      string    `json:"name" binding:"required"`
	Color     string    `json:"color" binding:"required"`
	Version   uint      `json:"version"`
	UpdatedAt time.Time `json:"updatedAt"`
}

func (h *CustomTagHandler) ListByUser(c *gin.Context) {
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

func (h *CustomTagHandler) CreateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}
	var payload customTagPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}
	if err := h.service.CreateByUser(c.Request.Context(), user, services.CloudCustomTagDTO{
		ID:        payload.ID,
		Name:      payload.Name,
		Color:     payload.Color,
		Version:   payload.Version,
		UpdatedAt: payload.UpdatedAt,
	}); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, gin.H{"data": payload})
}

func (h *CustomTagHandler) UpsertByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}
	var payload customTagPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}
	if err := h.service.UpdateByUser(c.Request.Context(), user, services.CloudCustomTagDTO{
		ID:        payload.ID,
		Name:      payload.Name,
		Color:     payload.Color,
		Version:   payload.Version,
		UpdatedAt: payload.UpdatedAt,
	}); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, gin.H{"data": payload})
}

func (h *CustomTagHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}
	tagID := c.Param("tagId")
	if tagID == "" {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}
	if err := h.service.DeleteByUser(c.Request.Context(), user, tagID); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, nil)
}
