package admin

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminMediaTagHandler struct {
	service    services.AdminMediaTagService
	contacts   services.AdminContactService
	translator *i18n.Manager
}

func NewAdminMediaTagHandler(service services.AdminMediaTagService, contacts services.AdminContactService, translator *i18n.Manager) *AdminMediaTagHandler {
	return &AdminMediaTagHandler{
		service:    service,
		contacts:   contacts,
		translator: translator,
	}
}

func (h *AdminMediaTagHandler) ListMediaTags(c *gin.Context) {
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

	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 100 {
		limit = 10
	}

	tags, total, err := h.service.ListMediaTags(c.Request.Context(), page, limit, search, tenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.mediaTag.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, tags, page, limit, total)
}

func (h *AdminMediaTagHandler) GetMediaTag(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	tag, err := h.service.GetMediaTag(c.Request.Context(), uint(id))
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.mediaTag.getFailed"), err)
		return
	}

	if tag == nil {
		response.NotFoundError(c, h.t(c, "error.mediaTag.notFound"))
		return
	}
	if !ensureTenantAccess(c, tag.TenantID) {
		return
	}

	response.Success(c, tag)
}

func (h *AdminMediaTagHandler) CreateMediaTag(c *gin.Context) {
	var payload struct {
		Name     string  `json:"name" binding:"required"`
		Color    *string `json:"color"`
		TenantID string  `json:"tenantId" binding:"required"`
		UserID   string  `json:"userId" binding:"required"`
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

	tag, err := h.service.CreateMediaTag(c.Request.Context(), services.AdminMediaTagCreate{
		Name:     payload.Name,
		Color:    payload.Color,
		TenantID: payload.TenantID,
		UserID:   payload.UserID,
	})
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.mediaTag.createFailed"), err)
		return
	}

	response.Success(c, tag)
}

func (h *AdminMediaTagHandler) UpdateMediaTag(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var payload struct {
		Name       *string `json:"name"`
		Color      *string `json:"color"`
		UsageCount *int    `json:"usageCount"`
	}

	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	existingTag, err := h.service.GetMediaTag(c.Request.Context(), uint(id))
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.mediaTag.getFailed"), err)
		return
	}
	if existingTag == nil {
		response.NotFoundError(c, h.t(c, "error.mediaTag.notFound"))
		return
	}
	if !ensureTenantAccess(c, existingTag.TenantID) {
		return
	}

	tag, err := h.service.UpdateMediaTag(c.Request.Context(), uint(id), services.AdminMediaTagUpdate{
		Name:       payload.Name,
		Color:      payload.Color,
		UsageCount: payload.UsageCount,
	})
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.mediaTag.updateFailed"), err)
		return
	}

	response.Success(c, tag)
}

func (h *AdminMediaTagHandler) DeleteMediaTag(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	existingTag, err := h.service.GetMediaTag(c.Request.Context(), uint(id))
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.mediaTag.getFailed"), err)
		return
	}
	if existingTag == nil {
		response.NotFoundError(c, h.t(c, "error.mediaTag.notFound"))
		return
	}
	if !ensureTenantAccess(c, existingTag.TenantID) {
		return
	}

	if err := h.service.DeleteMediaTag(c.Request.Context(), uint(id)); err != nil {
		response.InternalServerError(c, h.t(c, "error.mediaTag.deleteFailed"), err)
		return
	}

	response.Ok(c)
}

func (h *AdminMediaTagHandler) GetPopularMediaTags(c *gin.Context) {
	scopedTenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	tenantID := ""
	if scopedTenantID != nil {
		tenantID = strconv.FormatUint(uint64(*scopedTenantID), 10)
	}
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "20"))

	if limit < 1 || limit > 100 {
		limit = 20
	}

	tags, err := h.service.GetPopularMediaTags(c.Request.Context(), tenantID, limit)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.mediaTag.getPopularFailed"), err)
		return
	}

	response.Success(c, tags)
}

// t translates a key using the locale from the context.
func (h *AdminMediaTagHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
