package extension

import (
	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type SettingHandler struct {
	settingService *services.SettingService
	translator     *i18n.Manager
	AbstractHandler
}

func NewSettingHandler(service *services.SettingService, translator *i18n.Manager) *SettingHandler {
	return &SettingHandler{
		settingService:  service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

// User-based methods (optimized for extension use) - These use the mustUser helper

func (h *SettingHandler) ListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	settings, err := h.settingService.ListByUser(user.ID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, gin.H{"settings": settings})
}

func (h *SettingHandler) GetByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	key := c.Param("key")
	if key == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	setting, err := h.settingService.GetByUser(c.Request.Context(), user, key)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if setting == nil {
		response.NotFoundError(c, h.t(c, "error.notFound"))
		return
	}

	response.Success(c, gin.H{"setting": setting})
}

func (h *SettingHandler) SetByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	key := c.Param("key")
	if key == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req struct {
		Value any `json:"value" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	setting, err := h.settingService.SetSetting(user.TenantID, user.ID, key, req.Value)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"setting": setting})
}

func (h *SettingHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	key := c.Param("key")
	if key == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	if err := h.settingService.DeleteByUser(c.Request.Context(), user, key); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

func (h *SettingHandler) SyncByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req map[string]any
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	if err := h.settingService.SyncByUser(c.Request.Context(), user, req); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}
