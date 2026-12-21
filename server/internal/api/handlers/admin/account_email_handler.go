package admin

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/request"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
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
	if errors.Is(err, services.ErrNoAccountEmail) {
		// The portal offers binding only while verification is enforced (#72), so it needs to know.
		code, message := "NO_ACCOUNT_EMAIL", "This workspace has no account email."
		if s, c2, m, _, ok := services.AuthErrorPayload(err); ok {
			_ = s
			code, message = c2, m
		}
		c.AbortWithStatusJSON(http.StatusConflict, gin.H{"code": code, "message": message, "verificationRequired": h.auth.RequireVerifiedEmail()})
		return
	}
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
	if err := request.OptionalObject(c, &req); err != nil {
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
	if err := request.OptionalObject(c, &req); err != nil {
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
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "forbidden", "message": "Sign in to the Admin Portal to perform this action."})
		return false
	}
	return true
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

type attachEmailRequest struct {
	Email  string `json:"email" binding:"required"`
	Code   string `json:"code"`
	Locale string `json:"locale"`
}

// attachPrincipal returns the signed-in workspace admin binding the account email (issue #72).
func (h *AccountEmailHandler) attachPrincipal(c *gin.Context) (services.AttachPrincipal, bool) {
	if !requireAdminSession(c) {
		return services.AttachPrincipal{}, false
	}
	tenantID, ok := h.workspaceID(c)
	if !ok {
		return services.AttachPrincipal{}, false
	}
	admin, _ := middleware.GetAdminUser(c)
	if admin == nil {
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized", "message": "Authentication required"})
		return services.AttachPrincipal{}, false
	}
	// Binding creates the workspace's account owner: only the built-in admin role may (#72).
	if !repositories.AttachAdminRole(admin) {
		writeAccountEmailError(c, services.ErrAttachRequiresAdmin)
		return services.AttachPrincipal{}, false
	}
	return services.AttachPrincipal{TenantID: tenantID, AdminUserID: admin.ID}, true
}

// AttachSendCode handles POST /admin/auth/email/attach/send-code.
func (h *AccountEmailHandler) AttachSendCode(c *gin.Context) {
	p, ok := h.attachPrincipal(c)
	if !ok {
		return
	}
	var req attachEmailRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	if err := h.auth.SendAttachEmailCode(c.Request.Context(), p, req.Email, req.Locale); err != nil {
		writeAccountEmailResult(c, nil, err)
		return
	}
	response.Success(c, gin.H{"sent": true})
}

// AttachConfirm handles POST /admin/auth/email/attach/confirm.
func (h *AccountEmailHandler) AttachConfirm(c *gin.Context) {
	p, ok := h.attachPrincipal(c)
	if !ok {
		return
	}
	var req attachEmailRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	status, err := h.auth.AttachAccountEmail(c.Request.Context(), p, req.Email, req.Code)
	writeAccountEmailResult(c, status, err)
}

type transferEmailRequest struct {
	Email         string `json:"email" binding:"required"`
	Code          string `json:"code" binding:"omitempty,len=6,number"`
	Locale        string `json:"locale"`
	TenantID      uint   `json:"tenantId"`
	CaseReference string `json:"caseReference"`
}

func (h *AccountEmailHandler) TransferSend(c *gin.Context)    { h.transfer(c, false) }
func (h *AccountEmailHandler) TransferConfirm(c *gin.Context) { h.transfer(c, true) }

func (h *AccountEmailHandler) transfer(c *gin.Context, confirm bool) {
	if !requireAdminSession(c) {
		return
	}
	scope, ok := middleware.GetAdminScope(c)
	if !ok || scope.User == nil || scope.User.ID == 0 {
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
		return
	}
	if h.auth == nil {
		writeAccountEmailError(c, services.ErrEmailCodeUnavailable)
		return
	}
	var req transferEmailRequest
	if err := c.ShouldBindJSON(&req); err != nil || (confirm && req.Code == "") {
		response.BadRequestError(c, "Invalid email change request")
		return
	}
	input := services.MailboxChange{AdminID: scope.User.ID, NewEmail: req.Email, Code: req.Code, Locale: req.Locale}
	if scope.IsSuperAdmin {
		if confirm {
			writeAccountEmailError(c, services.ErrAttachRequiresAdmin)
			return
		}
		if req.TenantID == 0 || req.CaseReference == "" || req.Code != "" {
			response.BadRequestError(c, "Recovery requires a workspace and a case reference")
			return
		}
		input.Recovery = true
		input.CaseReference = req.CaseReference
		input.TenantID = req.TenantID
	} else {
		if req.TenantID != 0 || req.CaseReference != "" || scope.TenantID == nil || !repositories.AttachAdminRole(scope.User) {
			writeAccountEmailError(c, services.ErrAttachRequiresAdmin)
			return
		}
		input.TenantID = *scope.TenantID
	}
	var err error
	stage := "new"
	if confirm {
		err = h.auth.ConfirmMailboxChange(c.Request.Context(), input)
		stage = "complete"
	} else {
		if input.Recovery {
			stage = "pending"
		} else if req.Code == "" {
			stage = "current"
		}
		err = h.auth.SendMailboxChangeCode(c.Request.Context(), input)
	}
	if err != nil {
		if !writeAccountEmailError(c, err) {
			response.InternalServerError(c, "Account email change failed", err)
		}
		return
	}
	response.Success(c, gin.H{"stage": stage})
}

// CompleteRecovery needs both proofs from the recipient. A portal session
// cannot replace either proof and does not select the workspace.
func (h *AccountEmailHandler) CompleteRecovery(c *gin.Context) {
	var req struct {
		Token string `json:"token" binding:"required,len=64,hexadecimal"`
		Email string `json:"email" binding:"required"`
		Code  string `json:"code" binding:"required,len=6,number"`
	}
	c.Header("Cache-Control", "no-store")
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, "Invalid recovery request")
		return
	}
	if h.auth == nil {
		writeAccountEmailError(c, services.ErrEmailCodeUnavailable)
		return
	}
	if err := h.auth.CompleteRecovery(c.Request.Context(), req.Token, req.Email, req.Code); err != nil {
		if errors.Is(err, services.ErrEmailCodeUnavailable) {
			writeAccountEmailError(c, err)
			return
		}
		if _, _, _, _, known := services.AuthErrorPayload(err); !known {
			// Log only the failure type. SQL errors can include private values.
			response.InternalServerError(c, "Recovery could not be processed", fmt.Errorf("recovery failure (%T)", err))
			return
		}
		// Never disclose account, case or administrator state.
		writeAccountEmailError(c, services.ErrInvalidCode)
		return
	}
	response.Success(c, gin.H{"stage": "complete"})
}
