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

type settingValueRequest struct {
	Value interface{} `json:"value"`
}

type settingSyncRequest struct {
	Settings []services.SettingDTO `json:"settings"`
}

// GET /api/settings
func (h *SettingHandler) List(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	settings, err := h.settingService.GetAllSettings(tenant.ID, user.ID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"settings": settings})
}

// GET /api/settings/:key
func (h *SettingHandler) Get(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}
	key := c.Param("key")

	if key == "" {
		response.BadRequestError(c, "Missing setting key")
		return
	}

	setting, err := h.settingService.GetSetting(tenant.ID, user.ID, key)
	if err != nil {
		response.NotFoundError(c, "Setting not found")
		return
	}

	response.Success(c, gin.H{"setting": setting})
}

// PUT /api/settings/:key
func (h *SettingHandler) Set(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}
	key := c.Param("key")

	if key == "" {
		response.BadRequestError(c, "Missing setting key")
		return
	}

	var req settingValueRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, "Invalid request body")
		return
	}

	setting, err := h.settingService.SetSetting(tenant.ID, user.ID, key, req.Value)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"setting": setting})
}

// DELETE /api/settings/:key
func (h *SettingHandler) Delete(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}
	key := c.Param("key")

	if key == "" {
		response.BadRequestError(c, "Missing setting key")
		return
	}

	err := h.settingService.DeleteSetting(tenant.ID, user.ID, key)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

// POST /sync/settings
func (h *SettingHandler) Sync(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req settingSyncRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, "Invalid request body")
		return
	}

	syncedSettings, err := h.settingService.SyncSettings(tenant.ID, user.ID, req.Settings)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"settings": syncedSettings})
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
