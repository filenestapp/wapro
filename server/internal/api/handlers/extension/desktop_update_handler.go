package extension

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"path"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// DesktopUpdateHandler serves public update metadata and download redirects.
type DesktopUpdateHandler struct {
	service *services.DesktopUpdateService
}

// NewDesktopUpdateHandler creates a public desktop update handler.
func NewDesktopUpdateHandler(
	service *services.DesktopUpdateService,
) *DesktopUpdateHandler {
	return &DesktopUpdateHandler{service: service}
}

// Latest returns the latest platform release as JSON.
func (h *DesktopUpdateHandler) Latest(c *gin.Context) {
	platform := c.DefaultQuery("platform", "mac")
	data, err := h.service.GetLatestRelease(
		c.Request.Context(),
		c.Param("channel"),
		platform,
	)
	if err != nil {
		h.handleReadError(c, err)
		return
	}

	c.Header("Cache-Control", "public, max-age=60, must-revalidate")
	c.Data(http.StatusOK, "application/json; charset=utf-8", data)
}

// Releases returns published platform releases newest first.
func (h *DesktopUpdateHandler) Releases(c *gin.Context) {
	limit, err := strconv.Atoi(c.DefaultQuery("limit", "3"))
	if err != nil || limit < 1 || limit > 50 {
		response.BadRequestError(c, "Limit must be between 1 and 50.")
		return
	}
	releases, err := h.service.ListReleases(
		c.Request.Context(),
		c.Param("channel"),
		c.DefaultQuery("platform", "mac"),
		limit,
	)
	if err != nil {
		h.handleReadError(c, err)
		return
	}

	c.Header("Cache-Control", "public, max-age=60, must-revalidate")
	c.JSON(http.StatusOK, releases)
}

// Metadata serves raw electron-updater YAML.
func (h *DesktopUpdateHandler) Metadata(c *gin.Context) {
	data, contentType, err := h.service.GetUpdaterMetadata(
		c.Request.Context(),
		c.Param("channel"),
		path.Base(c.Request.URL.Path),
	)
	if err != nil {
		h.handleReadError(c, err)
		return
	}

	digest := sha256.Sum256(data)
	etag := `"` + hex.EncodeToString(digest[:]) + `"`
	if c.GetHeader("If-None-Match") == etag {
		c.Header("ETag", etag)
		c.Status(http.StatusNotModified)
		return
	}

	c.Header("Cache-Control", "public, max-age=60, must-revalidate")
	c.Header("ETag", etag)
	c.Data(http.StatusOK, contentType, data)
}

// Download redirects artifact and blockmap requests to R2.
func (h *DesktopUpdateHandler) Download(c *gin.Context) {
	downloadURL, err := h.service.GetArtifactDownloadURL(
		c.Request.Context(),
		c.Param("channel"),
		c.Param("version"),
		c.Param("platform"),
		c.Param("filename"),
		c.Request.Method,
	)
	if err != nil {
		h.handleReadError(c, err)
		return
	}

	c.Header("Cache-Control", "public, max-age=300")
	c.Redirect(http.StatusTemporaryRedirect, downloadURL)
}

func (h *DesktopUpdateHandler) handleReadError(
	c *gin.Context,
	err error,
) {
	switch {
	case errors.Is(err, services.ErrInvalidDesktopUpdate):
		response.BadRequestError(c, err.Error())
	case errors.Is(err, services.ErrDesktopUpdateNotFound):
		response.NotFoundError(c, "Desktop update not found.")
	default:
		response.InternalServerError(
			c,
			"Unable to load desktop update.",
			err,
		)
	}
}
