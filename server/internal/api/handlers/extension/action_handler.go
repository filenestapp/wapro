package extension

import (
	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type ActionHandler struct {
	actions          services.CloudActionService
	roleBasedActions services.ActionService
	AbstractHandler
}

func NewActionHandler(service services.CloudActionService, roleBasedActions services.ActionService, translator *i18n.Manager) *ActionHandler {
	return &ActionHandler{
		actions:          service,
		roleBasedActions: roleBasedActions,
		AbstractHandler:  *NewAbstractHandler(translator),
	}
}

type actionCreatePayload struct {
	ID          string `json:"id" binding:"required"`
	Name        string `json:"name" binding:"required"`
	Action      string `json:"action"`
	Checked     *int   `json:"checked"`
	Icon        string `json:"icon"`
	Label       string `json:"label"`
	Description string `json:"description"`
	Priority    *int   `json:"priority"`
}

type actionUpdatePayload struct {
	Name        *string `json:"name"`
	Action      *string `json:"action"`
	Checked     *int    `json:"checked"`
	Icon        *string `json:"icon"`
	Label       *string `json:"label"`
	Description *string `json:"description"`
	Priority    *int    `json:"priority"`
	Version     *uint   `json:"version"`
}

// Tenant-based methods

func (h *ActionHandler) List(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	actions, err := h.actions.ListActions(c.Request.Context(), tenant)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, h.toResponses(actions))
}

func (h *ActionHandler) Get(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	actionID := c.Param("actionId")
	if actionID == "" {
		response.BadRequestError(c, h.t(c, "error.action.invalid"))
		return
	}

	action, err := h.actions.GetAction(c.Request.Context(), tenant, actionID)
	if err != nil {
		switch err {
		case services.ErrCloudActionNotFound:
			response.NotFoundError(c, h.t(c, "error.action.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, h.toResponse(action))
}

func (h *ActionHandler) Create(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var req actionCreatePayload
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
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

	input := services.CreateActionInput{
		ActionID:    req.ID,
		Name:        req.Name,
		Action:      req.Action,
		Checked:     checked,
		Icon:        req.Icon,
		Label:       req.Label,
		Description: req.Description,
		Priority:    priority,
	}

	action, err := h.actions.CreateAction(c.Request.Context(), tenant, input)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, h.toResponse(action))
}

func (h *ActionHandler) Update(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	actionID := c.Param("actionId")
	if actionID == "" {
		response.BadRequestError(c, h.t(c, "error.action.invalid"))
		return
	}

	var req actionUpdatePayload
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	input := services.UpdateActionInput{
		Name:        req.Name,
		Action:      req.Action,
		Checked:     req.Checked,
		Icon:        req.Icon,
		Label:       req.Label,
		Description: req.Description,
		Priority:    req.Priority,
	}

	action, err := h.actions.UpdateAction(c.Request.Context(), tenant, actionID, input)
	if err != nil {
		switch err {
		case services.ErrCloudActionNotFound:
			response.NotFoundError(c, h.t(c, "error.action.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, h.toResponse(action))
}

func (h *ActionHandler) Delete(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	actionID := c.Param("actionId")
	if actionID == "" {
		response.BadRequestError(c, h.t(c, "error.action.invalid"))
		return
	}

	if err := h.actions.DeleteAction(c.Request.Context(), tenant, actionID); err != nil {
		switch err {
		case services.ErrCloudActionNotFound:
			response.NotFoundError(c, h.t(c, "error.action.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Ok(c)
}

// User-based methods (optimized for extension use)

func (h *ActionHandler) ListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	// Try to get role-based actions first
	roleActions, err := h.roleBasedActions.GetUserActionsWithChecked(c.Request.Context(), user.ID)
	if err == nil && len(roleActions) > 0 {
		// Convert role-based actions to response format
		responses := make([]actionResponse, 0, len(roleActions))
		for _, roleAction := range roleActions {
			if roleAction.Action != nil {
				responses = append(responses, actionResponse{
					ID:          roleAction.Action.ActionCode,
					Name:        roleAction.Action.Name,
					Action:      roleAction.Action.Action,
					Checked:     roleAction.Checked,
					Icon:        roleAction.Action.Icon,
					Label:       roleAction.Action.Label,
					Description: roleAction.Action.Description,
					IsDefault:   false, // Role-based actions are not "default" in the legacy sense
					Priority:    roleAction.Action.Priority,
					CreatedAt:   roleAction.Action.CreatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
					UpdatedAt:   roleAction.Action.UpdatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
				})
			}
		}
		response.Success(c, responses)
		return
	}

	// Fallback to legacy cloud actions if no role-based actions found
	actions, err := h.actions.ListActionsByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, h.toResponses(actions))
}

func (h *ActionHandler) GetByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	actionID := c.Param("actionId")
	if actionID == "" {
		response.BadRequestError(c, h.t(c, "error.action.invalid"))
		return
	}

	action, err := h.actions.GetActionByUser(c.Request.Context(), user, actionID)
	if err != nil {
		switch err {
		case services.ErrCloudActionNotFound:
			response.NotFoundError(c, h.t(c, "error.action.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, h.toResponse(action))
}

func (h *ActionHandler) CreateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req actionCreatePayload
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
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

	input := services.CreateActionInput{
		ActionID:    req.ID,
		Name:        req.Name,
		Action:      req.Action,
		Checked:     checked,
		Icon:        req.Icon,
		Label:       req.Label,
		Description: req.Description,
		Priority:    priority,
	}

	action, err := h.actions.CreateActionByUser(c.Request.Context(), user, input)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, h.toResponse(action))
}

func (h *ActionHandler) UpdateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	actionID := c.Param("actionId")
	if actionID == "" {
		response.BadRequestError(c, h.t(c, "error.action.invalid"))
		return
	}

	var req actionUpdatePayload
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	input := services.UpdateActionInput{
		Name:        req.Name,
		Action:      req.Action,
		Checked:     req.Checked,
		Icon:        req.Icon,
		Label:       req.Label,
		Description: req.Description,
		Priority:    req.Priority,
		Version:     req.Version,
	}

	action, err := h.actions.UpdateActionByUser(c.Request.Context(), user, actionID, input)
	if err != nil {
		switch err {
		case services.ErrCloudActionNotFound:
			response.NotFoundError(c, h.t(c, "error.action.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, h.toResponse(action))
}

func (h *ActionHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	actionID := c.Param("actionId")
	if actionID == "" {
		response.BadRequestError(c, h.t(c, "error.action.invalid"))
		return
	}

	if err := h.actions.DeleteActionByUser(c.Request.Context(), user, actionID); err != nil {
		switch err {
		case services.ErrCloudActionNotFound:
			response.NotFoundError(c, h.t(c, "error.action.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Ok(c)
}

// Default actions endpoint

func (h *ActionHandler) GetDefaults(c *gin.Context) {
	// Try to get common actions first (role-based system)
	commonActions, _, err := h.roleBasedActions.ListActions(c.Request.Context(), 1, 1000)
	if err == nil && len(commonActions) > 0 {
		// Convert common actions to response format
		responses := make([]actionResponse, 0, len(commonActions))
		for _, action := range commonActions {
			responses = append(responses, actionResponse{
				ID:          action.ActionCode,
				Name:        action.Name,
				Action:      action.Action,
				Checked:     0, // Default actions start unchecked
				Icon:        action.Icon,
				Label:       action.Label,
				Description: action.Description,
				IsDefault:   true,
				Priority:    action.Priority,
				CreatedAt:   action.CreatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
				UpdatedAt:   action.UpdatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
			})
		}
		response.Success(c, responses)
		return
	}

	// Fallback to legacy default actions
	actions, err := h.actions.GetDefaultActions(c.Request.Context())
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, actions)
}

type actionResponse struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Action      string `json:"action"`
	Checked     int    `json:"checked"`
	Icon        string `json:"icon"`
	Label       string `json:"label"`
	Description string `json:"description"`
	IsDefault   bool   `json:"isDefault"`
	Priority    int    `json:"priority"`
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
}

func (h *ActionHandler) toResponse(action *models.CloudAction) actionResponse {
	return actionResponse{
		ID:          action.ActionID,
		Name:        action.Name,
		Action:      action.Action,
		Checked:     action.Checked,
		Icon:        action.Icon,
		Label:       action.Label,
		Description: action.Description,
		IsDefault:   action.IsDefault,
		Priority:    action.Priority,
		CreatedAt:   action.CreatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
		UpdatedAt:   action.UpdatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
	}
}

func (h *ActionHandler) toResponses(actions []models.CloudAction) []actionResponse {
	items := make([]actionResponse, 0, len(actions))
	for i := range actions {
		items = append(items, h.toResponse(&actions[i]))
	}
	return items
}
