package admin

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// AccountEmailHandler lets a workspace admin verify the workspace's account email (issue #64).
type AccountEmailHandler struct {
	auth *services.AuthService
}

func NewAccountEmailHandler(auth *services.AuthService) *AccountEmailHandler {
	return &AccountEmailHandler{auth: auth}
}

// workspaceID returns the admin's workspace, answering 409 NO_ACCOUNT_EMAIL for an admin
// without one (a platform admin has no account email to verify).
func (h *AccountEmailHandler) workspaceID(c *gin.Context) (uint, bool) {
	if h.auth == nil {
		response.Error(c, http.StatusServiceUnavailable, http.StatusServiceUnavailable, "Email verification unavailable")
		return 0, false
	}
	scope, ok := middleware.GetAdminScope(c)
	if !ok {
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized", "message": "Authentication required"})
		return 0, false
	}
	if scope.IsSuperAdmin || scope.TenantID == nil || *scope.TenantID == 0 {
		writeAccountEmailError(c, services.ErrNoAccountEmail)
		return 0, false
	}
	return *scope.TenantID, true
}

// Status handles GET /admin/auth/email/verification.
func (h *AccountEmailHandler) Status(c *gin.Context) {
	tenantID, ok := h.workspaceID(c)
	if !ok {
		return
	}
	status, err := h.auth.AccountEmailStatus(c.Request.Context(), tenantID)
	writeAccountEmailResult(c, status, err)
}

// SendCode handles POST /admin/auth/email/verification/send-code.
func (h *AccountEmailHandler) SendCode(c *gin.Context) {
	if !requireAdminSession(c) {
		return
	}
	tenantID, ok := h.workspaceID(c)
	if !ok {
		return
	}
	var req struct {
		Locale string `json:"locale"`
	}
	if err := bindOptionalJSON(c, &req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	status, err := h.auth.SendAccountVerificationCode(c.Request.Context(), tenantID, req.Locale)
	writeAccountEmailResult(c, status, err)
}

// Confirm handles POST /admin/auth/email/verification/confirm.
func (h *AccountEmailHandler) Confirm(c *gin.Context) {
	if !requireAdminSession(c) {
		return
	}
	tenantID, ok := h.workspaceID(c)
	if !ok {
		return
	}
	var req struct {
		Code string `json:"code"`
	}
	if err := bindOptionalJSON(c, &req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	status, err := h.auth.VerifyAccountEmail(c.Request.Context(), tenantID, req.Code)
	writeAccountEmailResult(c, status, err)
}

// requireAdminSession refuses API keys: sending verification email and spending code attempts
// are for the signed-in person, whatever an integration key is allowed to read (issue #64).
func requireAdminSession(c *gin.Context) bool {
	if key, ok := middleware.GetAdminAPIKey(c); ok && key != nil {
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "forbidden", "message": "Sign in to the Admin Portal to verify the account email; API keys cannot."})
		return false
	}
	return true
}

// bindOptionalJSON decodes a JSON body when there is one; an empty body leaves req unchanged.
func bindOptionalJSON(c *gin.Context, req interface{}) error {
	if c.Request.Body == nil {
		return nil
	}
	dec := json.NewDecoder(c.Request.Body)
	err := dec.Decode(req)
	if errors.Is(err, io.EOF) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return errors.New("unexpected data after the JSON body")
	}
	return nil
}

func writeAccountEmailError(c *gin.Context, err error) bool {
	status, code, message, retryAfter, ok := services.AuthErrorPayload(err)
	if !ok {
		return false
	}
	body := gin.H{"code": code, "message": message}
	if retryAfter > 0 {
		body["retryAfterSeconds"] = retryAfter
		c.Header("Retry-After", strconv.Itoa(retryAfter))
	}
	c.AbortWithStatusJSON(status, body)
	return true
}

func writeAccountEmailResult(c *gin.Context, status *services.AccountEmailStatus, err error) {
	if err != nil {
		if writeAccountEmailError(c, err) {
			return
		}
		response.InternalServerError(c, "Failed to process email verification", err)
		return
	}
	response.Success(c, status)
}
