package admin

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminMediaHandler struct {
	service    services.AdminMediaService
	contacts   services.AdminContactService
	translator *i18n.Manager
}

func NewAdminMediaHandler(service services.AdminMediaService, contacts services.AdminContactService, translator *i18n.Manager) *AdminMediaHandler {
	return &AdminMediaHandler{
		service:    service,
		contacts:   contacts,
		translator: translator,
	}
}

func (h *AdminMediaHandler) ListMedia(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "10"))
	search := c.Query("search")
	scopedTenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	tenantID := ""
	if scopedTenantID != nil {
		tenantID = strconv.FormatUint(uint64(*scopedTenantID), 10)
	}
	mediaType := c.Query("type") // image, video, audio, document, other

	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 100 {
		limit = 10
	}

	media, total, err := h.service.ListMedia(c.Request.Context(), page, limit, search, tenantID, mediaType)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.media.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, media, page, limit, total)
}

func (h *AdminMediaHandler) GetMedia(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	media, err := h.service.GetMedia(c.Request.Context(), uint(id))
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.media.getFailed"), err)
		return
	}

	if media == nil {
		response.NotFoundError(c, h.t(c, "error.media.notFound"))
		return
	}
	if !ensureTenantAccess(c, media.TenantID) {
		return
	}

	response.Success(c, media)
}

func (h *AdminMediaHandler) CreateMedia(c *gin.Context) {
	var payload struct {
		Name         string   `json:"name" binding:"required"`
		OriginalName string   `json:"originalName" binding:"required"`
		Type         string   `json:"type" binding:"required"`
		Size         int64    `json:"size" binding:"required"`
		Url          string   `json:"url" binding:"required"`
		LocalPath    *string  `json:"localPath"`
		MimeType     string   `json:"mimeType" binding:"required"`
		ChatId       *string  `json:"chatId"`
		MessageId    *string  `json:"messageId"`
		Width        *int     `json:"width"`
		Height       *int     `json:"height"`
		Duration     *float64 `json:"duration"`
		Tags         []string `json:"tags"`
		Description  *string  `json:"description"`
		ThumbnailUrl *string  `json:"thumbnailUrl"`
		Checksum     *string  `json:"checksum"`
		TenantID     string   `json:"tenantId" binding:"required"`
		UserID       string   `json:"userId" binding:"required"`
	}

	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	scopedTenantID, ok := requireScopedTenantID(c, payload.TenantID)
	if !ok {
		return
	}
	payload.TenantID = strconv.FormatUint(uint64(scopedTenantID), 10)
	userID, err := strconv.ParseUint(payload.UserID, 10, 32)
	if err != nil {
		response.BadRequestError(c, "Invalid userId")
		return
	}
	found, err := userInTenant(c, h.contacts, uint(userID), &scopedTenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	if !found {
		response.NotFoundError(c, h.t(c, "error.user.notFound"))
		return
	}

	media, err := h.service.CreateMedia(c.Request.Context(), services.AdminMediaCreate{
		Name:         payload.Name,
		OriginalName: payload.OriginalName,
		Type:         payload.Type,
		Size:         payload.Size,
		Url:          payload.Url,
		LocalPath:    payload.LocalPath,
		MimeType:     payload.MimeType,
		ChatId:       payload.ChatId,
		MessageId:    payload.MessageId,
		Width:        payload.Width,
		Height:       payload.Height,
		Duration:     payload.Duration,
		Tags:         payload.Tags,
		Description:  payload.Description,
		ThumbnailUrl: payload.ThumbnailUrl,
		Checksum:     payload.Checksum,
		TenantID:     payload.TenantID,
		UserID:       payload.UserID,
	})
	if response.StorageLimitReached(c, err) {
		return
	}
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.media.createFailed"), err)
		return
	}

	response.Success(c, media)
}

func (h *AdminMediaHandler) UpdateMedia(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var payload struct {
		Name         *string  `json:"name"`
		Tags         []string `json:"tags"`
		Description  *string  `json:"description"`
		UsedCount    *int     `json:"usedCount"`
		ThumbnailUrl *string  `json:"thumbnailUrl"`
	}

	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	existingMedia, err := h.service.GetMedia(c.Request.Context(), uint(id))
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.media.getFailed"), err)
		return
	}
	if existingMedia == nil {
		response.NotFoundError(c, h.t(c, "error.media.notFound"))
		return
	}
	if !ensureTenantAccess(c, existingMedia.TenantID) {
		return
	}

	media, err := h.service.UpdateMedia(c.Request.Context(), uint(id), services.AdminMediaUpdate{
		Name:         payload.Name,
		Tags:         payload.Tags,
		Description:  payload.Description,
		UsedCount:    payload.UsedCount,
		ThumbnailUrl: payload.ThumbnailUrl,
	})
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.media.updateFailed"), err)
		return
	}

	response.Success(c, media)
}

func (h *AdminMediaHandler) DeleteMedia(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	existingMedia, err := h.service.GetMedia(c.Request.Context(), uint(id))
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.media.getFailed"), err)
		return
	}
	if existingMedia == nil {
		response.NotFoundError(c, h.t(c, "error.media.notFound"))
		return
	}
	if !ensureTenantAccess(c, existingMedia.TenantID) {
		return
	}

	if err := h.service.DeleteMedia(c.Request.Context(), uint(id)); err != nil {
		response.InternalServerError(c, h.t(c, "error.media.deleteFailed"), err)
		return
	}

	response.Ok(c)
}

func (h *AdminMediaHandler) GetMediaStats(c *gin.Context) {
	scopedTenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	tenantID := ""
	if scopedTenantID != nil {
		tenantID = strconv.FormatUint(uint64(*scopedTenantID), 10)
	}

	stats, err := h.service.GetMediaStats(c.Request.Context(), tenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.media.statsFailed"), err)
		return
	}

	response.Success(c, stats)
}

// t translates a key using the locale from the context.
func (h *AdminMediaHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
