package admin

import (
	"encoding/json"
	"errors"
	"net/http"
	"reflect"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminRoleHandler struct {
	db         *gorm.DB
	translator *i18n.Manager
}

func NewAdminRoleHandler(db *gorm.DB, translator *i18n.Manager) *AdminRoleHandler {
	return &AdminRoleHandler{
		db:         db,
		translator: translator,
	}
}

type CreateRoleRequest struct {
	TenantID    *uint  `json:"tenantId"`
	Name        string `json:"name" binding:"required"`
	DisplayName string `json:"displayName" binding:"required"`
	Description string `json:"description"`
	Permissions string `json:"permissions"`
	IsActive    *bool  `json:"isActive"`
}

type UpdateRoleRequest struct {
	TenantID    *uint  `json:"tenantId"`
	Name        string `json:"name"`
	DisplayName string `json:"displayName"`
	Description string `json:"description"`
	Permissions string `json:"permissions"`
	IsActive    *bool  `json:"isActive"`
}

type AdminRoleResponse struct {
	ID          uint      `json:"id"`
	TenantID    *uint     `json:"tenantId,omitempty"`
	TenantName  string    `json:"tenantName,omitempty"`
	TenantCode  string    `json:"tenantCode,omitempty"`
	Name        string    `json:"name"`
	DisplayName string    `json:"displayName"`
	Description string    `json:"description"`
	Permissions string    `json:"permissions"`
	IsActive    bool      `json:"isActive"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

// t translates a key using the locale from the context.
func (h *AdminRoleHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}

func (h *AdminRoleHandler) toRoleResponse(role *models.AdminRole) AdminRoleResponse {
	var tenantID *uint
	var tenantName string
	var tenantCode string
	if role.TenantID != nil {
		tenantID = role.TenantID
	}
	if role.Tenant != nil {
		tenantName = role.Tenant.Name
		tenantCode = role.Tenant.Code
	}

	return AdminRoleResponse{
		ID:          role.ID,
		TenantID:    tenantID,
		TenantName:  tenantName,
		TenantCode:  tenantCode,
		Name:        role.Name,
		DisplayName: role.DisplayName,
		Description: role.Description,
		Permissions: role.Permissions,
		IsActive:    role.IsActive,
		CreatedAt:   role.CreatedAt,
		UpdatedAt:   role.UpdatedAt,
	}
}

func (h *AdminRoleHandler) normalizeRolePermissionsForUser(c *gin.Context, currentUser *models.AdminUser, raw string) (string, bool) {
	permissions := parseAdminRolePermissionInput(raw)
	if len(permissions) == 0 {
		response.BadRequestError(c, "At least one role permission is required")
		return "", false
	}

	if !h.permissionsExist(c, permissions) {
		return "", false
	}

	if _, ok := middleware.GetAdminAPIKey(c); ok && !h.canGrant(c, permissions) {
		return "", false
	}

	if middleware.IsAdminSuperAdmin(currentUser) {
		return strings.Join(permissions, ","), true
	}

	for _, permission := range permissions {
		if permission == "*" {
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Cannot grant wildcard permissions")
			return "", false
		}
	}

	granted, err := h.permissionsForRole(c, currentUser.Role, currentUser.TenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return "", false
	}

	for _, permission := range permissions {
		allowed := false
		for _, grantedPermission := range granted {
			if adminRolePermissionMatches(grantedPermission, permission) {
				allowed = true
				break
			}
		}
		if !allowed {
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Cannot grant permissions outside current role")
			return "", false
		}
	}

	return strings.Join(permissions, ","), true
}

// canGrant answers the request itself when the administrator or API key does
// not have all these permissions.
func (h *AdminRoleHandler) canGrant(c *gin.Context, permissions []string) bool {
	err := services.EnsureCanGrant(c.Request.Context(), h.db, adminWriteCredential(c, ""), permissions)
	if errors.Is(err, services.ErrInsufficientPerms) {
		response.Error(c, http.StatusForbidden, http.StatusForbidden, "Cannot grant permissions outside current role")
		return false
	}
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return false
	}
	return true
}

func (h *AdminRoleHandler) permissionsExist(c *gin.Context, permissions []string) bool {
	names := make([]string, 0, len(permissions))
	for _, permission := range permissions {
		if permission != "*" {
			names = append(names, permission)
		}
	}
	if len(names) == 0 {
		return true
	}

	var count int64
	if err := h.db.WithContext(c.Request.Context()).Model(&models.AdminPermission{}).Where("name IN ?", names).Count(&count).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return false
	}
	if count != int64(len(names)) {
		response.BadRequestError(c, "Unknown role permission")
		return false
	}
	return true
}

func (h *AdminRoleHandler) permissionsForRole(c *gin.Context, roleName string, tenantID *uint) ([]string, error) {
	var role models.AdminRole
	query := h.db.WithContext(c.Request.Context()).Where("name = ? AND is_active = ?", roleName, true)
	if tenantID != nil {
		query = query.Where("tenant_id = ? OR tenant_id IS NULL", *tenantID).Order("tenant_id IS NULL ASC")
	} else {
		query = query.Where("tenant_id IS NULL")
	}
	if err := query.First(&role).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return defaultAdminRolePermissions(roleName), nil
		}
		return nil, err
	}
	permissions := parseAdminRolePermissionInput(role.Permissions)
	if len(permissions) == 0 {
		return defaultAdminRolePermissions(roleName), nil
	}
	return permissions, nil
}

func parseAdminRolePermissionInput(raw string) []string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return []string{}
	}

	var values []string
	if strings.HasPrefix(trimmed, "[") {
		_ = json.Unmarshal([]byte(trimmed), &values)
	} else {
		values = strings.Split(trimmed, ",")
	}

	normalized := make([]string, 0, len(values))
	seen := make(map[string]struct{}, len(values))
	for _, value := range values {
		permission := strings.TrimSpace(value)
		if permission == "" {
			continue
		}
		if _, exists := seen[permission]; exists {
			continue
		}
		seen[permission] = struct{}{}
		normalized = append(normalized, permission)
	}
	return normalized
}

func adminRolePermissionMatches(granted string, requested string) bool {
	if granted == "*" || granted == requested {
		return true
	}

	grantedResource, grantedAction, ok := splitAdminRolePermission(granted)
	if !ok {
		return false
	}
	requestedResource, requestedAction, ok := splitAdminRolePermission(requested)
	if !ok {
		return false
	}

	if grantedResource == "tenants" && requestedResource == "tenant_public_configs" {
		return (grantedAction == "read" && requestedAction == "get") ||
			(grantedAction == "update" && requestedAction == "update")
	}
	if grantedResource == "messages" && requestedResource == "call_logs" {
		return (grantedAction == "read" && isReadLikeAdminRoleAction(requestedAction)) ||
			(grantedAction == "delete" && requestedAction == "delete")
	}
	if grantedResource != requestedResource {
		return false
	}

	switch grantedAction {
	case "read":
		return isReadLikeAdminRoleAction(requestedAction)
	case "update":
		return requestedAction == "update" || requestedAction == "deactivate" ||
			requestedAction == "deactivate_user" || requestedAction == "update_permissions" ||
			requestedAction == "update_actions"
	case "delete":
		return requestedAction == "delete" || requestedAction == "cleanup"
	default:
		return false
	}
}

func splitAdminRolePermission(permission string) (string, string, bool) {
	parts := strings.Split(permission, ":")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return "", "", false
	}
	return parts[0], parts[1], true
}

func isReadLikeAdminRoleAction(action string) bool {
	switch action {
	case "list", "get", "dashboard", "tenant_growth", "user_activity", "top_tenants",
		"system_health", "recent_activity", "list_by_participants", "list_by_direction", "list_chats", "get_chat", "get_contact_messages",
		"get_group_chat", "get_by_phone", "get_by_contact_phone", "list_by_whatsapp_user_phone", "get_by_chat_user", "get_by_chat_id", "test_contact_messages", "popular", "stats", "get_permissions", "get_actions",
		"error_statistics":
		return true
	default:
		return false
	}
}

func defaultAdminRolePermissions(role string) []string {
	switch role {
	case "super_admin":
		return []string{"*"}
	case "admin":
		return []string{
			"admin_users:list", "admin_users:get", "admin_users:create", "admin_users:update", "admin_users:delete",
			"analytics:dashboard", "analytics:top_tenants", "analytics:system_health",
			"users:list", "users:get", "users:create", "users:update", "users:delete",
			"tenants:list", "tenants:get", "tenants:update",
			"tenant_public_configs:get", "tenant_public_configs:update",
			"billing:manage",
			"seats:list", "seats:manage",
			"contacts:list", "contacts:get", "contacts:list_by_whatsapp_user_phone", "contacts:get_by_chat_user", "contacts:get_by_chat_id", "contacts:create", "contacts:update", "contacts:delete",
			"knowledge:list", "knowledge:get", "knowledge:create", "knowledge:update", "knowledge:delete",
			"messages:list", "messages:get", "messages:delete",
			"call_logs:list", "call_logs:get", "call_logs:list_by_participants", "call_logs:delete",
			"todos:list", "todos:get", "todos:delete",
			"campaigns:list", "campaigns:get", "campaigns:delete",
			"time_based_replies:list", "time_based_replies:get", "time_based_replies:delete",
			"custom_tags:list", "custom_tags:get", "custom_tags:delete",
			"chat_messages:list", "chat_messages:list_chats", "chat_messages:get_chat", "chat_messages:get_group_chat", "chat_messages:search_group_messages", "chat_messages:get_contact_messages", "chat_messages:get_by_phone", "chat_messages:get_by_contact_phone",
			"permissions:list", "permissions:get",
			"roles:list", "roles:get", "roles:create", "roles:update", "roles:delete",
			"sessions:list", "sessions:get", "sessions:deactivate", "sessions:delete", "sessions:cleanup", "sessions:deactivate_user",
			"api_keys:list", "api_keys:get", "api_keys:create", "api_keys:update", "api_keys:delete",
			"swagger:get",
			"actions:list", "actions:get", "actions:create", "actions:update", "actions:delete",
			"cloud_actions:list", "cloud_actions:get", "cloud_actions:create", "cloud_actions:update", "cloud_actions:delete",
			"settings:list", "settings:get",
			"whatsapp_roles:list", "whatsapp_roles:get", "whatsapp_roles:create", "whatsapp_roles:update", "whatsapp_roles:delete", "whatsapp_roles:get_permissions", "whatsapp_roles:update_permissions", "whatsapp_roles:get_actions", "whatsapp_roles:update_actions",
		}
	case "viewer":
		return []string{
			"admin_users:list", "admin_users:get",
			"analytics:dashboard", "analytics:top_tenants", "analytics:system_health",
			"users:list", "users:get",
			"seats:list",
			"tenants:list", "tenants:get",
			"tenant_public_configs:get",
			"contacts:list", "contacts:get", "contacts:list_by_whatsapp_user_phone", "contacts:get_by_chat_user", "contacts:get_by_chat_id",
			"knowledge:list", "knowledge:get",
			"messages:list", "messages:get",
			"call_logs:list", "call_logs:get", "call_logs:list_by_participants",
			"todos:list", "todos:get",
			"campaigns:list", "campaigns:get",
			"time_based_replies:list", "time_based_replies:get",
			"custom_tags:list", "custom_tags:get",
			"chat_messages:list", "chat_messages:list_chats", "chat_messages:get_chat", "chat_messages:get_group_chat", "chat_messages:search_group_messages", "chat_messages:get_contact_messages", "chat_messages:get_by_phone", "chat_messages:get_by_contact_phone",
			"permissions:list", "permissions:get",
			"roles:list", "roles:get",
			"sessions:list", "sessions:get",
			"api_keys:list", "api_keys:get",
			"swagger:get",
			"actions:list", "actions:get",
			"cloud_actions:list", "cloud_actions:get",
			"settings:list", "settings:get",
			"whatsapp_roles:list", "whatsapp_roles:get", "whatsapp_roles:get_permissions", "whatsapp_roles:get_actions",
		}
	default:
		return []string{}
	}
}

// visibleRoles limits a query to the global roles and those of the workspace.
func visibleRoles(c *gin.Context, query *gorm.DB) *gorm.DB {
	scope, ok := middleware.GetAdminScope(c)
	if ok && !scope.IsSuperAdmin && scope.TenantID != nil {
		return query.Where("tenant_id = ? OR tenant_id IS NULL", *scope.TenantID)
	}
	return middleware.ApplyAdminTenantScope(c, query, "tenant_id")
}

func (h *AdminRoleHandler) ListRoles(c *gin.Context) {
	pageStr := c.DefaultQuery("page", "1")
	pageSizeStr := c.DefaultQuery("pageSize", "20")

	page, _ := strconv.Atoi(pageStr)
	pageSize, _ := strconv.Atoi(pageSizeStr)

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	var roles []models.AdminRole
	var total int64

	query := visibleRoles(c, h.db.Model(&models.AdminRole{}).Preload("Tenant"))

	// Get total count
	if err := query.Count(&total).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Get paginated roles
	offset := (page - 1) * pageSize
	if err := query.Order("tenant_id IS NULL DESC, created_at DESC").Limit(pageSize).Offset(offset).Find(&roles).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	roleResponses := make([]AdminRoleResponse, 0, len(roles))
	for i := range roles {
		roleResponses = append(roleResponses, h.toRoleResponse(&roles[i]))
	}

	response.SuccessWithPagination(c, roleResponses, page, pageSize, total)
}

func (h *AdminRoleHandler) GetRole(c *gin.Context) {
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}

	var role models.AdminRole
	query := visibleRoles(c, h.db.Preload("Tenant"))
	if err := query.First(&role, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.role.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, h.toRoleResponse(&role))
}

var errRoleNameTaken = errors.New("role name is taken")

// checkRoleName refuses a role whose name is taken:
// administrators refer to their role by name, and the role of the workspace
// goes before the global and the built-in one. The database compares the names
// as it does when it looks up a role.
func checkRoleName(tx *gorm.DB, id uint) error {
	var taken int64
	err := tx.Table("admin_roles AS r").Where("r.id = ?", id).
		Where(`(r.tenant_id IS NOT NULL AND r.name IN ('admin', 'viewer', 'super_admin')) OR EXISTS (
			SELECT 1 FROM admin_roles o WHERE o.id <> r.id AND o.name = r.name
			AND (o.tenant_id IS NULL OR r.tenant_id IS NULL OR o.tenant_id = r.tenant_id))`).
		Count(&taken).Error
	if err == nil && taken > 0 {
		return errRoleNameTaken
	}
	return err
}

// writeRole creates or saves a role unless its name is taken.
func (h *AdminRoleHandler) writeRole(c *gin.Context, role *models.AdminRole, write func(*gorm.DB, any) *gorm.DB) error {
	return h.db.WithContext(c.Request.Context()).Transaction(func(tx *gorm.DB) error {
		if err := write(tx, role).Error; err != nil {
			return err
		}
		return checkRoleName(tx, role.ID)
	})
}

func (h *AdminRoleHandler) writeRoleNameConflict(c *gin.Context, err error) bool {
	if !errors.Is(err, errRoleNameTaken) {
		return false
	}
	response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, "error.role.alreadyExists"))
	return true
}

func (h *AdminRoleHandler) CreateRole(c *gin.Context) {
	currentUser, exists := middleware.GetAdminUser(c)
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.required"))
		return
	}

	var req CreateRoleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	roleTenantID := req.TenantID
	if !middleware.IsAdminSuperAdmin(currentUser) {
		if currentUser.TenantID == nil {
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Tenant access denied")
			return
		}
		roleTenantID = currentUser.TenantID
	}

	name := strings.TrimSpace(req.Name)
	if name == "" {
		response.BadRequestError(c, "Role name is required")
		return
	}

	isActive := true
	if req.IsActive != nil {
		isActive = *req.IsActive
	}
	permissions, ok := h.normalizeRolePermissionsForUser(c, currentUser, req.Permissions)
	if !ok {
		return
	}

	role := models.AdminRole{
		TenantID:    roleTenantID,
		Name:        name,
		DisplayName: req.DisplayName,
		Description: req.Description,
		Permissions: permissions,
		IsActive:    isActive,
	}

	if err := h.writeRole(c, &role, (*gorm.DB).Create); err != nil {
		if h.writeRoleNameConflict(c, err) {
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if err := h.db.Preload("Tenant").First(&role, role.ID).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, h.toRoleResponse(&role))
}

func (h *AdminRoleHandler) UpdateRole(c *gin.Context) {
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}

	currentUser, exists := middleware.GetAdminUser(c)
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.required"))
		return
	}

	var role models.AdminRole
	query := middleware.ApplyAdminTenantScope(c, h.db.Preload("Tenant"), "tenant_id")
	if err := query.First(&role, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.role.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	var req UpdateRoleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// The changes below can also give the role to other administrators.
	if !h.canGrant(c, parseAdminRolePermissionInput(role.Permissions)) {
		return
	}

	original := role
	// Update fields
	if name := strings.TrimSpace(req.Name); name != "" {
		role.Name = name
	}
	if middleware.IsAdminSuperAdmin(currentUser) {
		role.TenantID = req.TenantID
	}
	if req.DisplayName != "" {
		role.DisplayName = req.DisplayName
	}
	if req.Description != "" {
		role.Description = req.Description
	}
	if req.Permissions != "" {
		permissions, ok := h.normalizeRolePermissionsForUser(c, currentUser, req.Permissions)
		if !ok {
			return
		}
		role.Permissions = permissions
	}
	if req.IsActive != nil {
		role.IsActive = *req.IsActive
	}

	// Its administrators would lose the role, or get another one of that name.
	if role.Name != original.Name || !role.IsActive && original.IsActive || !reflect.DeepEqual(role.TenantID, original.TenantID) {
		if h.refuseRoleInUse(c, &original) {
			return
		}
	}

	if err := h.writeRole(c, &role, (*gorm.DB).Save); err != nil {
		if h.writeRoleNameConflict(c, err) {
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if err := h.db.Preload("Tenant").First(&role, role.ID).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, h.toRoleResponse(&role))
}

// refuseRoleInUse answers the request itself when administrators have the role.
// A global role counts in every workspace.
func (h *AdminRoleHandler) refuseRoleInUse(c *gin.Context, role *models.AdminRole) bool {
	query := h.db.WithContext(c.Request.Context()).Model(&models.AdminUser{}).Where("role = ?", role.Name)
	if role.TenantID != nil {
		query = query.Where("tenant_id = ?", *role.TenantID)
	}
	var count int64
	if err := query.Count(&count).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return true
	}
	if count > 0 {
		response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, "error.role.inUse"))
		return true
	}
	return false
}

func (h *AdminRoleHandler) DeleteRole(c *gin.Context) {
	id, ok := idParam(c, h.t(c, "error.invalid.id"))
	if !ok {
		return
	}

	var role models.AdminRole
	query := middleware.ApplyAdminTenantScope(c, h.db, "tenant_id")
	if err := query.First(&role, id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			response.NotFoundError(c, h.t(c, "error.role.notFound"))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if h.refuseRoleInUse(c, &role) {
		return
	}

	// Hard delete
	if err := h.db.Unscoped().Delete(&role).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}
