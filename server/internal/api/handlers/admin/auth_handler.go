package admin

import (
	"log"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminAuthHandler struct {
	adminService *services.AdminAuthService
	translator   *i18n.Manager
}

func NewAdminAuthHandler(adminService *services.AdminAuthService, translator *i18n.Manager) *AdminAuthHandler {
	return &AdminAuthHandler{
		adminService: adminService,
		translator:   translator,
	}
}

// Login handles admin login
func (h *AdminAuthHandler) Login(c *gin.Context) {
	var req services.LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	log.Printf("🔐 Admin login attempt for username: %s", req.Username)

	ipAddress := c.ClientIP()
	userAgent := c.GetHeader("User-Agent")

	resp, err := h.adminService.Login(c.Request.Context(), req, ipAddress, userAgent)
	if err != nil {
		switch err {
		case services.ErrInvalidCredentials:
			response.UnauthorizedError(c, h.t(c, "error.login.invalidCredentials"))
		default:
			response.InternalServerError(c, h.t(c, "error.login.failed"), err)
		}
		return
	}

	response.Success(c, resp)
}

// Logout handles admin logout
func (h *AdminAuthHandler) Logout(c *gin.Context) {
	token := c.GetHeader("Authorization")
	if token == "" {
		response.BadRequestError(c, h.t(c, "error.auth.missingHeader"))
		return
	}

	// Extract token from "Bearer <token>"
	if len(token) > 7 && token[:7] == "Bearer " {
		token = token[7:]
	}

	err := h.adminService.Logout(c.Request.Context(), token)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.logout.failed"), err)
		return
	}

	response.Ok(c)
}

// Me returns current admin user info
func (h *AdminAuthHandler) Me(c *gin.Context) {
	user, exists := middleware.GetAdminUser(c)
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.required"))
		return
	}

	userInfo, err := h.adminService.GetUser(c.Request.Context(), user.ID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.auth.required"), err)
		return
	}

	// Get user permissions
	permissions, err := h.adminService.GetPermissionsForUser(c.Request.Context(), user)
	if err != nil {
		permissions = []string{}
	}

	response.Success(c, gin.H{
		"user":        userInfo,
		"permissions": permissions,
	})
}

// ChangePassword handles password change
func (h *AdminAuthHandler) ChangePassword(c *gin.Context) {
	if !requireAdminSession(c) {
		return
	}
	_, exists := middleware.GetAdminUser(c)
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.required"))
		return
	}

	var req services.ChangePasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	err := h.adminService.ChangePassword(c.Request.Context(), adminWriteCredential(c, ""), req)
	if writeAdminEditConflict(c, err) {
		return
	}
	if err != nil {
		switch err {
		case services.ErrInvalidCredentials:
			response.BadRequestError(c, h.t(c, "error.password.incorrect"))
		default:
			response.InternalServerError(c, h.t(c, "error.password.changeFailed"), err)
		}
		return
	}

	response.Ok(c)
}

func adminWriteCredential(c *gin.Context, permission string) repositories.AdminWriteCredential {
	user, _ := middleware.GetAdminUser(c)
	key, _ := middleware.GetAdminAPIKey(c)
	var token string
	if scheme, value, ok := strings.Cut(c.GetHeader("Authorization"), " "); ok && strings.EqualFold(scheme, "Bearer") {
		token = value
	}
	actor := repositories.AdminWriteCredential{User: user, APIKey: key, SessionToken: token}
	if permission != "" {
		actor.Authorize = services.AuthorizeAdminWrite(c.Request.Context(), user, key, permission)
	}
	return actor
}

// AdminUserHandler handles admin user management
type AdminUserHandler struct {
	adminService *services.AdminAuthService
	translator   *i18n.Manager
}

func NewAdminUserHandler(adminService *services.AdminAuthService, translator *i18n.Manager) *AdminUserHandler {
	return &AdminUserHandler{
		adminService: adminService,
		translator:   translator,
	}
}

// CreateUser creates a new admin user
func (h *AdminUserHandler) CreateUser(c *gin.Context) {
	currentUser, exists := middleware.GetAdminUser(c)
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.required"))
		return
	}

	var req services.CreateUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Set default role if not provided
	if req.Role == "" {
		req.Role = "admin"
	}

	user, err := h.adminService.CreateUser(c.Request.Context(), req, currentUser.ID)
	if err != nil {
		switch err {
		case services.ErrUserExists:
			response.Error(c, http.StatusConflict, http.StatusConflict, h.t(c, "error.user.alreadyExists"))
		default:
			response.InternalServerError(c, h.t(c, "error.user.createFailed"), err)
		}
		return
	}

	response.Success(c, user)
}

// GetUser gets a user by ID
func (h *AdminUserHandler) GetUser(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	user, err := h.adminService.GetUser(c.Request.Context(), uint(id))
	if err != nil {
		switch err {
		case services.ErrUserNotFound:
			response.NotFoundError(c, h.t(c, "error.user.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.user.getFailed"), err)
		}
		return
	}

	response.Success(c, user)
}

// ListUsers lists all users with pagination
func (h *AdminUserHandler) ListUsers(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "20"))

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	users, total, err := h.adminService.ListUsers(c.Request.Context(), page, pageSize)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.user.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, users, page, pageSize, total)
}

// UpdateUser updates a user
func (h *AdminUserHandler) UpdateUser(c *gin.Context) {
	currentUser, exists := middleware.GetAdminUser(c)
	if !exists {
		response.UnauthorizedError(c, h.t(c, "error.auth.required"))
		return
	}

	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	var req services.UpdateUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	user, err := h.adminService.UpdateUser(c.Request.Context(), uint(id), req, currentUser.ID)
	if err != nil {
		switch err {
		case services.ErrUserNotFound:
			response.NotFoundError(c, h.t(c, "error.user.notFound"))
		default:
			response.InternalServerError(c, h.t(c, "error.user.updateFailed"), err)
		}
		return
	}

	response.Success(c, user)
}

// DeleteUser deletes a user
func (h *AdminUserHandler) DeleteUser(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.ParseUint(idStr, 10, 32)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.invalid.id"))
		return
	}

	err = h.adminService.DeleteUser(c.Request.Context(), uint(id))
	if writeAdminEditConflict(c, err) {
		return
	}
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.user.deleteFailed"), err)
		return
	}

	response.Ok(c)
}

// t translates a key using the locale from the context.
func (h *AdminAuthHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}

// t translates a key using the locale from the context.
func (h *AdminUserHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
