package extension

import (
	"fmt"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type PluginHandler struct {
	plugins    services.CloudPluginService
	translator *i18n.Manager
	AbstractHandler
}

func NewPluginHandler(plugins services.CloudPluginService, translator *i18n.Manager) *PluginHandler {
	return &PluginHandler{
		plugins:         plugins,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

// GetPlugins retrieves all plugins for the current user
func (h *PluginHandler) GetPlugins(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	plugins, err := h.plugins.ListPluginsByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, plugins)
}

// GetPlugin retrieves a single plugin by ID
func (h *PluginHandler) GetPlugin(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	pluginID := c.Param("id")

	plugin, err := h.plugins.GetPluginByUser(c.Request.Context(), user, pluginID)
	if err != nil {
		response.NotFoundError(c, "Plugin not found")
		return
	}

	response.Success(c, plugin)
}

// CreatePlugin creates a new plugin
func (h *PluginHandler) CreatePlugin(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var input struct {
		ID           string `json:"id"`
		Name         string `json:"name" binding:"required"`
		Icon         string `json:"icon"`
		ActionID     string `json:"actionId" binding:"required,max=40"`
		SyncActionID string `json:"syncActionId" binding:"max=40"`
		Scope        string `json:"scope" binding:"required,oneof=all individual group"`
		Position     string `json:"position" binding:"required,oneof=right-of-name below-name"`
		Enabled      bool   `json:"enabled"`
	}

	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Use provided ID or generate a new one
	pluginID := input.ID
	if pluginID == "" {
		pluginID = generatePluginID()
	}

	serviceInput := services.CreatePluginInput{
		PluginID:     pluginID,
		Name:         input.Name,
		Icon:         input.Icon,
		ActionID:     input.ActionID,
		SyncActionID: input.SyncActionID,
		Scope:        input.Scope,
		Position:     input.Position,
		Enabled:      input.Enabled,
	}

	plugin, err := h.plugins.CreatePluginByUser(c.Request.Context(), user, serviceInput)
	if err != nil {
		response.InternalServerError(c, "Failed to create plugin", err)
		return
	}

	response.Success(c, plugin)
}

// UpdatePlugin updates an existing plugin
func (h *PluginHandler) UpdatePlugin(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	pluginID := c.Param("id")

	var input struct {
		Name         *string `json:"name"`
		Icon         *string `json:"icon"`
		ActionID     *string `json:"actionId" binding:"omitempty,min=1,max=40"`
		SyncActionID *string `json:"syncActionId" binding:"omitempty,max=40"`
		Scope        *string `json:"scope"`
		Position     *string `json:"position"`
		Enabled      *bool   `json:"enabled"`
	}

	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Verify plugin exists
	_, err := h.plugins.GetPluginByUser(c.Request.Context(), user, pluginID)
	if err != nil {
		response.NotFoundError(c, "Plugin not found")
		return
	}

	serviceInput := services.UpdatePluginInput{
		Name:         input.Name,
		Icon:         input.Icon,
		ActionID:     input.ActionID,
		SyncActionID: input.SyncActionID,
		Scope:        input.Scope,
		Position:     input.Position,
		Enabled:      input.Enabled,
	}

	plugin, err := h.plugins.UpdatePluginByUser(c.Request.Context(), user, pluginID, serviceInput)
	if err != nil {
		response.InternalServerError(c, "Failed to update plugin", err)
		return
	}

	response.Success(c, plugin)
}

// DeletePlugin deletes a plugin
func (h *PluginHandler) DeletePlugin(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	pluginID := c.Param("id")

	// Verify plugin exists before deleting
	_, err := h.plugins.GetPluginByUser(c.Request.Context(), user, pluginID)
	if err != nil {
		response.NotFoundError(c, "Plugin not found")
		return
	}

	err = h.plugins.DeletePluginByUser(c.Request.Context(), user, pluginID)
	if err != nil {
		response.InternalServerError(c, "Failed to delete plugin", err)
		return
	}

	response.Success(c, gin.H{"message": "Plugin deleted successfully"})
}

// generatePluginID generates a unique plugin ID
func generatePluginID() string {
	return fmt.Sprintf("plugin_%s", uuid.New().String()[:8])
}
