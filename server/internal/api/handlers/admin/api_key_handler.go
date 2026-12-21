package admin

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminAPIKeyHandler struct {
	adminService *services.AdminAuthService
	translator   *i18n.Manager
}

func NewAdminAPIKeyHandler(adminService *services.AdminAuthService, translator *i18n.Manager) *AdminAPIKeyHandler {
	return &AdminAPIKeyHandler{
		adminService: adminService,
		translator:   translator,
	}
}

func (h *AdminAPIKeyHandler) List(c *gin.Context) {
	currentUser, exists := middleware.GetAdminUser(c)
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.required"))
		return
	}

	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "20"))
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	apiKeys, total, err := h.adminService.ListAPIKeys(c.Request.Context(), currentUser, page, pageSize)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.SuccessWithPagination(c, apiKeys, page, pageSize, total)
}

func (h *AdminAPIKeyHandler) Get(c *gin.Context) {
	currentUser, exists := middleware.GetAdminUser(c)
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.required"))
		return
	}

	id, ok := h.parseID(c)
	if !ok {
		return
	}

	apiKey, err := h.adminService.GetAPIKey(c.Request.Context(), currentUser, id)
	if err != nil {
		h.handleAPIKeyError(c, err)
		return
	}

	response.Success(c, apiKey)
}

func (h *AdminAPIKeyHandler) Create(c *gin.Context) {
	_, exists := middleware.GetAdminUser(c)
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.required"))
		return
	}

	var req services.CreateAdminAPIKeyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	result, err := h.adminService.CreateAPIKey(c.Request.Context(), adminWriteCredential(c, ""), req)
	if err != nil {
		h.handleAPIKeyError(c, err)
		return
	}

	response.Success(c, result)
}

func (h *AdminAPIKeyHandler) Update(c *gin.Context) {
	_, exists := middleware.GetAdminUser(c)
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.required"))
		return
	}

	id, ok := h.parseID(c)
	if !ok {
		return
	}

	var req services.UpdateAdminAPIKeyRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	apiKey, err := h.adminService.UpdateAPIKey(c.Request.Context(), adminWriteCredential(c, ""), id, req)
	if err != nil {
		h.handleAPIKeyError(c, err)
		return
	}

	response.Success(c, apiKey)
}

func (h *AdminAPIKeyHandler) Delete(c *gin.Context) {
	_, exists := middleware.GetAdminUser(c)
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.required"))
		return
	}

	id, ok := h.parseID(c)
	if !ok {
		return
	}

	if err := h.adminService.DeleteAPIKey(c.Request.Context(), adminWriteCredential(c, ""), id); err != nil {
		h.handleAPIKeyError(c, err)
		return
	}

	response.Ok(c)
}

func (h *AdminAPIKeyHandler) parseID(c *gin.Context) (uint, bool) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 32)
	if err != nil || id == 0 {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return 0, false
	}
	return uint(id), true
}

func (h *AdminAPIKeyHandler) handleAPIKeyError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, repositories.ErrLinkIdentityChanged):
		response.Error(c, http.StatusConflict, http.StatusConflict, "Credentials changed. Refresh and try again.")
	case errors.Is(err, gorm.ErrRecordNotFound):
		response.NotFoundError(c, "API key not found")
	case errors.Is(err, services.ErrInsufficientPerms):
		response.Error(c, http.StatusForbidden, http.StatusForbidden, "Insufficient permissions to grant API key")
	case errors.Is(err, services.ErrInvalidAPIKey):
		response.BadRequestError(c, "Invalid API key")
	default:
		response.InternalServerError(c, h.t(c, "error.internal"), err)
	}
}

func (h *AdminAPIKeyHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
