package extension

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// writeAuthContractError writes contract auth errors ({"code": "INVALID_CODE", ...}).
// It returns false when err is not a contract auth error.
func writeAuthContractError(c *gin.Context, err error) bool {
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

// SendEmailCode handles POST /api/auth/email/send-code.
func (h *AuthHandler) SendEmailCode(c *gin.Context) {
	var req services.SendEmailCodeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	if err := h.auth.SendEmailCode(c.Request.Context(), req); err != nil {
		if writeAuthContractError(c, err) {
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, gin.H{"sent": true, "expiresInSeconds": 600, "resendAfterSeconds": 60})
}

// ResetPassword handles POST /api/auth/password/reset.
func (h *AuthHandler) ResetPassword(c *gin.Context) {
	var req services.ResetPasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	if err := h.auth.ResetPassword(c.Request.Context(), req); err != nil {
		if writeAuthContractError(c, err) {
			return
		}
		if errors.Is(err, services.ErrWeakPassword) {
			response.BadRequestError(c, err.Error())
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, gin.H{"reset": true})
}

// GoogleSignIn handles POST /api/auth/google.
func (h *AuthHandler) GoogleSignIn(c *gin.Context) {
	var req services.GoogleSignInRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	res, err := h.auth.SignInWithGoogle(c.Request.Context(), req)
	h.writeGoogleResult(c, res, err)
}

// GoogleExchange handles POST /api/auth/google/exchange (desktop loopback PKCE).
func (h *AuthHandler) GoogleExchange(c *gin.Context) {
	var req services.GoogleExchangeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	res, err := h.auth.ExchangeGoogleCode(c.Request.Context(), req)
	h.writeGoogleResult(c, res, err)
}

func (h *AuthHandler) writeGoogleResult(c *gin.Context, res *services.SelfServeAuthResult, err error) {
	if err != nil {
		if writeAuthContractError(c, err) {
			return
		}
		switch {
		case errors.Is(err, services.ErrEmailExists):
			response.Error(c, http.StatusConflict, http.StatusConflict, "Email is already registered")
		case errors.Is(err, services.ErrInvalidCredentials):
			response.UnauthorizedError(c, "Account is not active")
		case errors.Is(err, services.ErrTenantInactive):
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Workspace is inactive")
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}
	response.Success(c, formatSelfServeAuthResponse(res))
}

// AccountVerificationSendRequest is the body of POST /api/auth/email/verification/send-code.
type AccountVerificationSendRequest struct {
	Locale string `json:"locale"`
}

// AccountVerificationConfirmRequest is the body of POST /api/auth/email/verification/confirm.
type AccountVerificationConfirmRequest struct {
	Code string `json:"code"`
}

// bindOptionalJSON decodes a JSON body when there is one; an empty body (including a chunked or
// WebSocket-bridged request without Content-Length) leaves req unchanged.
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

// AccountEmailStatus handles GET /api/auth/email/verification.
func (h *AuthHandler) AccountEmailStatus(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}
	status, err := h.auth.AccountEmailStatus(c.Request.Context(), user.TenantID)
	h.writeAccountEmailResult(c, status, err)
}

// SendAccountVerificationCode handles POST /api/auth/email/verification/send-code.
func (h *AuthHandler) SendAccountVerificationCode(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}
	var req AccountVerificationSendRequest
	if err := bindOptionalJSON(c, &req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	status, err := h.auth.SendAccountVerificationCode(c.Request.Context(), user.TenantID, req.Locale)
	h.writeAccountEmailResult(c, status, err)
}

// ConfirmAccountVerification handles POST /api/auth/email/verification/confirm.
func (h *AuthHandler) ConfirmAccountVerification(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}
	var req AccountVerificationConfirmRequest
	if err := bindOptionalJSON(c, &req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	status, err := h.auth.VerifyAccountEmail(c.Request.Context(), user.TenantID, req.Code)
	h.writeAccountEmailResult(c, status, err)
}

func (h *AuthHandler) writeAccountEmailResult(c *gin.Context, status *services.AccountEmailStatus, err error) {
	if err != nil {
		if writeAuthContractError(c, err) {
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, status)
}

// AttachEmailRequest is the body of POST /api/auth/email/attach/send-code and /confirm.
type AttachEmailRequest struct {
	Email  string `json:"email" binding:"required"`
	Code   string `json:"code"`
	Locale string `json:"locale"`
}

// SendAttachEmailCode handles POST /api/auth/email/attach/send-code (issue #72).
func (h *AuthHandler) SendAttachEmailCode(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}
	var req AttachEmailRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	err := h.auth.SendAttachEmailCode(c.Request.Context(),
		services.AttachPrincipal{TenantID: user.TenantID, UserID: user.ID}, req.Email, req.Locale)
	if err != nil {
		h.writeAccountEmailResult(c, nil, err)
		return
	}
	response.Success(c, gin.H{"sent": true})
}

// ConfirmAttachEmail handles POST /api/auth/email/attach/confirm (issue #72).
func (h *AuthHandler) ConfirmAttachEmail(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}
	var req AttachEmailRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	status, err := h.auth.AttachAccountEmail(c.Request.Context(),
		services.AttachPrincipal{TenantID: user.TenantID, UserID: user.ID}, req.Email, req.Code)
	h.writeAccountEmailResult(c, status, err)
}
