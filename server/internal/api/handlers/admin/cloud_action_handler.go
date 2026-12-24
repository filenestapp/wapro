package admin

import (
	"encoding/json"
	"errors"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminCloudActionHandler struct {
	db         *gorm.DB
	actions    services.CloudActionService
	translator *i18n.Manager
}

func NewAdminCloudActionHandler(db *gorm.DB, actions services.CloudActionService, translator *i18n.Manager) *AdminCloudActionHandler {
	return &AdminCloudActionHandler{
		db:         db,
		actions:    actions,
		translator: translator,
	}
}

type adminCloudActionPayload struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Action      string `json:"action"`
	Checked     *int   `json:"checked"`
	Icon        string `json:"icon"`
	Label       string `json:"label"`
	Description string `json:"description"`
	Priority    *int   `json:"priority"`
}

// adminCloudActionUpdate holds the fields to change. An empty text clears the field, a missing one keeps it.
type adminCloudActionUpdate struct {
	Name        *string `json:"name"`
	Action      *string `json:"action"`
	Checked     *int    `json:"checked"`
	Icon        *string `json:"icon"`
	Label       *string `json:"label"`
	Description *string `json:"description"`
	Priority    *int    `json:"priority"`
}

type adminCloudActionResponse struct {
	ID            string `json:"id"`
	TenantID      uint   `json:"tenantId"`
	UserID        uint   `json:"userId"`
	Name          string `json:"name"`
	Action        string `json:"action"`
	Checked       int    `json:"checked"`
	Icon          string `json:"icon"`
	Label         string `json:"label"`
	Description   string `json:"description"`
	IsDefault     bool   `json:"isDefault"`
	Priority      int    `json:"priority"`
	Version       uint   `json:"version"`
	DataUpdatedAt string `json:"dataUpdatedAt"`
	Source        string `json:"source"`
	CreatedAt     string `json:"createdAt"`
	UpdatedAt     string `json:"updatedAt"`
}

func (h *AdminCloudActionHandler) List(c *gin.Context) {
	user, ok := h.resolveUser(c)
	if !ok {
		return
	}

	actions, err := h.actions.ListActionsByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	items := make([]adminCloudActionResponse, 0, len(actions))
	for i := range actions {
		items = append(items, h.toResponse(&actions[i]))
	}
	response.Success(c, items)
}

func (h *AdminCloudActionHandler) Get(c *gin.Context) {
	user, ok := h.resolveUser(c)
	if !ok {
		return
	}

	action, err := h.actions.GetActionByUser(c.Request.Context(), user, c.Param("actionId"))
	if err != nil {
		h.handleActionError(c, err)
		return
	}
	response.Success(c, h.toResponse(action))
}

func (h *AdminCloudActionHandler) Create(c *gin.Context) {
	user, ok := h.resolveUser(c)
	if !ok {
		return
	}

	var req adminCloudActionPayload
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	if !validActionConfig(req.Action) {
		response.BadRequestError(c, h.t(c, "error.action.invalidConfig"))
		return
	}

	checked := 0
	if req.Checked != nil {
		checked = *req.Checked
	}
	priority := 0
	if req.Priority != nil {
		priority = *req.Priority
	}

	action, err := h.actions.CreateActionByUser(c.Request.Context(), user, services.CreateActionInput{
		ActionID:    req.ID,
		Name:        req.Name,
		Action:      req.Action,
		Checked:     checked,
		Icon:        req.Icon,
		Label:       req.Label,
		Description: req.Description,
		Priority:    priority,
	})
	if err != nil {
		h.handleActionError(c, err)
		return
	}
	response.Success(c, h.toResponse(action))
}

func (h *AdminCloudActionHandler) Update(c *gin.Context) {
	user, ok := h.resolveUser(c)
	if !ok {
		return
	}

	var req adminCloudActionUpdate
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	if req.Name != nil && strings.TrimSpace(*req.Name) == "" {
		h.handleActionError(c, services.ErrActionInvalidInput)
		return
	}
	if req.Action != nil && !validActionConfig(*req.Action) {
		response.BadRequestError(c, h.t(c, "error.action.invalidConfig"))
		return
	}

	// Without a version the service raises it, so that devices take over the change.
	input := services.UpdateActionInput{
		Name:        req.Name,
		Action:      req.Action,
		Checked:     req.Checked,
		Icon:        req.Icon,
		Label:       req.Label,
		Description: req.Description,
		Priority:    req.Priority,
	}

	action, err := h.actions.UpdateActionByUser(c.Request.Context(), user, c.Param("actionId"), input)
	if err != nil {
		h.handleActionError(c, err)
		return
	}
	response.Success(c, h.toResponse(action))
}

func (h *AdminCloudActionHandler) Delete(c *gin.Context) {
	user, ok := h.resolveUser(c)
	if !ok {
		return
	}

	if err := h.actions.DeleteActionByUser(c.Request.Context(), user, c.Param("actionId")); err != nil {
		h.handleActionError(c, err)
		return
	}
	response.Ok(c)
}

// validActionConfig reports whether config is empty or a JSON object, as devices expect it.
func validActionConfig(config string) bool {
	config = strings.TrimSpace(config)
	return config == "" || strings.HasPrefix(config, "{") && json.Valid([]byte(config))
}

func (h *AdminCloudActionHandler) resolveUser(c *gin.Context) (*models.User, bool) {
	userID, err := strconv.ParseUint(c.Query("userId"), 10, 32)
	if err != nil || userID == 0 {
		response.BadRequestError(c, "userId is required")
		return nil, false
	}

	var user models.User
	if err := h.db.WithContext(c.Request.Context()).Where("id = ?", uint(userID)).First(&user).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			response.NotFoundError(c, h.t(c, "error.user.notFound"))
			return nil, false
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return nil, false
	}
	if !ensureTenantAccess(c, user.TenantID) {
		return nil, false
	}
	return &user, true
}

func (h *AdminCloudActionHandler) handleActionError(c *gin.Context, err error) {
	switch err {
	case services.ErrCloudActionNotFound:
		response.NotFoundError(c, h.t(c, "error.action.notFound"))
	case services.ErrActionInvalidInput:
		response.BadRequestError(c, h.t(c, "error.action.invalid"))
	default:
		response.InternalServerError(c, h.t(c, "error.internal"), err)
	}
}

func (h *AdminCloudActionHandler) toResponse(action *models.CloudAction) adminCloudActionResponse {
	return adminCloudActionResponse{
		ID:            action.ActionID,
		TenantID:      action.TenantID,
		UserID:        action.UserID,
		Name:          action.Name,
		Action:        action.Action,
		Checked:       action.Checked,
		Icon:          action.Icon,
		Label:         action.Label,
		Description:   action.Description,
		IsDefault:     action.IsDefault,
		Priority:      action.Priority,
		Version:       action.Version,
		DataUpdatedAt: action.DataUpdatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
		Source:        action.Source,
		CreatedAt:     action.CreatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
		UpdatedAt:     action.UpdatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
	}
}

func (h *AdminCloudActionHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
