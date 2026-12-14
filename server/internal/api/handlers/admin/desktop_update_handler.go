package admin

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// DesktopUpdateHandler manages authenticated release publishing.
type DesktopUpdateHandler struct {
	service *services.DesktopUpdateService
}

// NewDesktopUpdateHandler creates an admin desktop update handler.
func NewDesktopUpdateHandler(
	service *services.DesktopUpdateService,
) *DesktopUpdateHandler {
	return &DesktopUpdateHandler{service: service}
}

// Prepare creates direct-to-R2 upload URLs for a validated release.
func (h *DesktopUpdateHandler) Prepare(c *gin.Context) {
	var release services.DesktopUpdateRelease
	if err := c.ShouldBindJSON(&release); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	prepared, err := h.service.PrepareRelease(c.Request.Context(), release)
	if err != nil {
		h.handleError(c, err)
		return
	}
	response.Success(c, prepared)
}

// Publish verifies uploaded artifacts and advances the latest release metadata.
func (h *DesktopUpdateHandler) Publish(c *gin.Context) {
	var release services.DesktopUpdateRelease
	if err := c.ShouldBindJSON(&release); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	if release.Version != c.Param("version") {
		response.BadRequestError(c, "Path and payload versions must match.")
		return
	}

	published, err := h.service.PublishRelease(
		c.Request.Context(),
		release,
	)
	if err != nil {
		h.handleError(c, err)
		return
	}
	response.Success(c, published)
}

func (h *DesktopUpdateHandler) handleError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, services.ErrInvalidDesktopUpdate):
		response.BadRequestError(c, err.Error())
	case errors.Is(err, services.ErrDesktopUpdateIncomplete):
		response.Error(
			c,
			http.StatusConflict,
			http.StatusConflict,
			err.Error(),
		)
	default:
		response.InternalServerError(
			c,
			"Desktop update operation failed.",
			err,
		)
	}
}
