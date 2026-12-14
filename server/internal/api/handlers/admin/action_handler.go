package admin

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminActionHandler struct {
	actionService services.ActionService
	translator    *i18n.Manager
}

func NewAdminActionHandler(actionService services.ActionService, translator *i18n.Manager) *AdminActionHandler {
	return &AdminActionHandler{
		actionService: actionService,
		translator:    translator,
	}
}

// Action management endpoints

type CreateActionRequest struct {
	ActionID    string `json:"actionId" binding:"required"`
	Name        string `json:"name" binding:"required"`
	Action      string `json:"action"`
	Icon        string `json:"icon"`
	Label       string `json:"label"`
	Description string `json:"description"`
	Priority    int    `json:"priority"`
}

type UpdateActionRequest struct {
	Name        *string `json:"name"`
	Action      *string `json:"action"`
	Icon        *string `json:"icon"`
	Label       *string `json:"label"`
	Description *string `json:"description"`
	Priority    *int    `json:"priority"`
	IsActive    *bool   `json:"isActive"`
}

func (h *AdminActionHandler) ListActions(c *gin.Context) {
	// Parse pagination parameters
	page := 1
	pageSize := 20

	if pageStr := c.Query("page"); pageStr != "" {
		if p, err := strconv.Atoi(pageStr); err == nil && p > 0 {
			page = p
		}
	}

	if pageSizeStr := c.Query("pageSize"); pageSizeStr != "" {
		if ps, err := strconv.Atoi(pageSizeStr); err == nil && ps > 0 && ps <= 100 {
			pageSize = ps
		}
	}

	actions, total, err := h.actionService.ListActions(c.Request.Context(), page, pageSize)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.SuccessWithPagination(c, actions, page, pageSize, total)
}

func (h *AdminActionHandler) GetAction(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	action, err := h.actionService.GetAction(c.Request.Context(), uint(id))
	if err != nil {
		if err == services.ErrActionNotFound {
			response.NotFoundError(c, h.t(c, "error.action.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, action)
}

func (h *AdminActionHandler) CreateAction(c *gin.Context) {
	var req CreateActionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	action := &models.CommonAction{
		ActionCode:  req.ActionID,
		Name:        req.Name,
		Action:      req.Action,
		Icon:        req.Icon,
		Label:       req.Label,
		Description: req.Description,
		Priority:    req.Priority,
		IsActive:    true,
	}

	if err := h.actionService.CreateAction(c.Request.Context(), action); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, action)
}

func (h *AdminActionHandler) UpdateAction(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var req UpdateActionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	action, err := h.actionService.GetAction(c.Request.Context(), uint(id))
	if err != nil {
		if err == services.ErrActionNotFound {
			response.NotFoundError(c, h.t(c, "error.action.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Update fields if provided
	if req.Name != nil {
		action.Name = *req.Name
	}
	if req.Action != nil {
		action.Action = *req.Action
	}
	if req.Icon != nil {
		action.Icon = *req.Icon
	}
	if req.Label != nil {
		action.Label = *req.Label
	}
	if req.Description != nil {
		action.Description = *req.Description
	}
	if req.Priority != nil {
		action.Priority = *req.Priority
	}
	if req.IsActive != nil {
		action.IsActive = *req.IsActive
	}

	if err := h.actionService.UpdateAction(c.Request.Context(), action); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, action)
}

func (h *AdminActionHandler) DeleteAction(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	if err := h.actionService.DeleteAction(c.Request.Context(), uint(id)); err != nil {
		if err == services.ErrActionNotFound {
			response.NotFoundError(c, h.t(c, "error.action.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

func (h *AdminActionHandler) ListRoles(c *gin.Context) {
	// Parse pagination parameters
	page := 1
	pageSize := 20

	if pageStr := c.Query("page"); pageStr != "" {
		if p, err := strconv.Atoi(pageStr); err == nil && p > 0 {
			page = p
		}
	}

	if pageSizeStr := c.Query("pageSize"); pageSizeStr != "" {
		if ps, err := strconv.Atoi(pageSizeStr); err == nil && ps > 0 && ps <= 100 {
			pageSize = ps
		}
	}

	roles, total, err := h.actionService.ListRoles(c.Request.Context(), page, pageSize)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.SuccessWithPagination(c, roles, page, pageSize, total)
}

func (h *AdminActionHandler) GetRole(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	role, err := h.actionService.GetRole(c.Request.Context(), uint(id))
	if err != nil {
		if err == services.ErrRoleNotFound {
			response.NotFoundError(c, h.t(c, "error.role.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, role)
}

func (h *AdminActionHandler) CreateRole(c *gin.Context) {
	var req CreateWhatsAppRoleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	role := &models.WhatsAppRole{
		Name:        req.Name,
		Description: req.Description,
		IsActive:    true,
		IsDefault:   req.IsDefault,
	}

	if err := h.actionService.CreateRole(c.Request.Context(), role); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, role)
}

func (h *AdminActionHandler) UpdateRole(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var req UpdateWhatsAppRoleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	role, err := h.actionService.GetRole(c.Request.Context(), uint(id))
	if err != nil {
		if err == services.ErrRoleNotFound {
			response.NotFoundError(c, h.t(c, "error.role.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Update fields if provided
	if req.Name != nil {
		role.Name = *req.Name
	}
	if req.Description != nil {
		role.Description = *req.Description
	}
	if req.IsActive != nil {
		role.IsActive = *req.IsActive
	}
	if req.IsDefault != nil {
		role.IsDefault = *req.IsDefault
	}

	if err := h.actionService.UpdateRole(c.Request.Context(), role); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, role)
}

func (h *AdminActionHandler) DeleteRole(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	if err := h.actionService.DeleteRole(c.Request.Context(), uint(id)); err != nil {
		if err == services.ErrRoleNotFound {
			response.NotFoundError(c, h.t(c, "error.role.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

// User role assignment endpoints

type AssignRoleRequest struct {
	UserID uint `json:"userId" binding:"required"`
	RoleID uint `json:"roleId" binding:"required"`
}

func (h *AdminActionHandler) GetUserRoles(c *gin.Context) {
	userIDParam := c.Param("userId")
	userID, err := strconv.ParseUint(userIDParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	roles, err := h.actionService.GetUserRoles(c.Request.Context(), uint(userID))
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, roles)
}

func (h *AdminActionHandler) AssignRoleToUser(c *gin.Context) {
	var req AssignRoleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	if err := h.actionService.AssignRoleToUser(c.Request.Context(), req.UserID, req.RoleID); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

func (h *AdminActionHandler) RemoveRoleFromUser(c *gin.Context) {
	userIDParam := c.Param("userId")
	userID, err := strconv.ParseUint(userIDParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	roleIDParam := c.Param("roleId")
	roleID, err := strconv.ParseUint(roleIDParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	if err := h.actionService.RemoveRoleFromUser(c.Request.Context(), uint(userID), uint(roleID)); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

// Role action assignment endpoints

type AssignActionToRoleRequest struct {
	ActionID uint `json:"actionId" binding:"required"`
	Checked  int  `json:"checked"` // 0 or 1
}

func (h *AdminActionHandler) GetRoleActions(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	roleActions, err := h.actionService.GetRoleActionsWithChecked(c.Request.Context(), uint(id))
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Convert to response format with action details
	type RoleActionResponse struct {
		ID       uint                 `json:"id"`
		RoleID   uint                 `json:"roleId"`
		ActionID uint                 `json:"actionId"`
		Checked  int                  `json:"checked"`
		Action   *models.CommonAction `json:"action"`
	}

	responses := make([]RoleActionResponse, 0, len(roleActions))
	for _, ra := range roleActions {
		if ra.Action != nil {
			responses = append(responses, RoleActionResponse{
				ID:       ra.ID,
				RoleID:   ra.RoleID,
				ActionID: ra.ActionID,
				Checked:  ra.Checked,
				Action:   ra.Action,
			})
		}
	}

	response.Success(c, responses)
}

func (h *AdminActionHandler) AssignActionToRole(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var req AssignActionToRoleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	if err := h.actionService.AssignActionToRole(c.Request.Context(), uint(id), req.ActionID, req.Checked); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

func (h *AdminActionHandler) RemoveActionFromRole(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	actionIDParam := c.Param("actionId")
	actionID, err := strconv.ParseUint(actionIDParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	if err := h.actionService.RemoveActionFromRole(c.Request.Context(), uint(id), uint(actionID)); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

func (h *AdminActionHandler) UpdateRoleActionChecked(c *gin.Context) {
	idParam := c.Param("id")
	id, err := strconv.ParseUint(idParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	actionIDParam := c.Param("actionId")
	actionID, err := strconv.ParseUint(actionIDParam, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var req struct {
		Checked int `json:"checked" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	if err := h.actionService.UpdateRoleActionChecked(c.Request.Context(), uint(id), uint(actionID), req.Checked); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

// Helper methods

// t translates a key using the locale from the context.
func (h *AdminActionHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
