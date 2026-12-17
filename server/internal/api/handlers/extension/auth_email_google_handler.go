package extension

import (
	"errors"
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
