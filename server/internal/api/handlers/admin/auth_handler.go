package admin

import (
	"errors"
	"net/http"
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
	accounts     *services.AuthService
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

// SetAccounts wires the account service that verifies Google sign-ins.
func (h *AdminAuthHandler) SetAccounts(accounts *services.AuthService) {
	h.accounts = accounts
}

// GoogleSignIn handles POST /admin/auth/google. It answers like Login.
func (h *AdminAuthHandler) GoogleSignIn(c *gin.Context) {
	var req services.AdminGoogleSignInRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	token, err := "", services.ErrGoogleNotConfigured
	if h.accounts != nil {
		token, err = h.accounts.SignInAdminWithGoogle(c.Request.Context(), req, services.AdminClient{
			IPAddress: c.ClientIP(),
			UserAgent: c.GetHeader("User-Agent"),
		})
	}
	if err != nil {
		if status, code, message, _, ok := services.AuthErrorPayload(err); ok {
			c.AbortWithStatusJSON(status, gin.H{"code": code, "message": message})
			return
		}
		if errors.Is(err, services.ErrTenantInactive) {
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Account or workspace is inactive")
			return
		}
		response.InternalServerError(c, h.t(c, "error.login.failed"), err)
		return
	}
	resp, err := h.adminService.SessionResponse(c.Request.Context(), token)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.login.failed"), err)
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
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Get user permissions
	permissions, err := h.adminService.GetPermissionsForUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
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

// t translates a key using the locale from the context.
func (h *AdminAuthHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
