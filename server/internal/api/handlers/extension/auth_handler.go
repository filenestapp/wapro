package extension

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// AuthHandler manages identify/login requests coming from the extension.
type AuthHandler struct {
	auth       *services.AuthService
	translator *i18n.Manager
	AbstractHandler
}

// NewAuthHandler creates a new AuthHandler.
func NewAuthHandler(auth *services.AuthService, translator *i18n.Manager) *AuthHandler {
	return &AuthHandler{
		auth:            auth,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

type identifyPayload struct {
	User struct {
		ID            string `json:"id" binding:"required"`
		Name          string `json:"name"`
		Phone         string `json:"phone"`
		Locale        string `json:"locale"`
		ProfilePicURL string `json:"profilePicUrl"`
	} `json:"user"`
}

type identifyResponse struct {
	User         identifyUserResponse             `json:"user"`
	Permissions  *services.ExtensionPermissionSet `json:"permissions"`
	Token        string                           `json:"token"`
	RefreshToken string                           `json:"refreshToken,omitempty"`
	ExpiresAt    int64                            `json:"expiresAt"`
}

type identifyUserResponse struct {
	ExternalID  string `json:"externalId"`
	ID          uint   `json:"id"`
	DisplayName string `json:"displayName"`
	Phone       string `json:"phone"`
	Locale      string `json:"locale"`
	Role        string `json:"role"`
}

func (h *AuthHandler) Identify(c *gin.Context) {
	var payload identifyPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	if h.auth == nil || !h.auth.AllowLegacyIdentify() {
		guest := services.FreeGuestPermissionSet()
		response.Success(c, gin.H{
			"guest":        true,
			"requiresAuth": true,
			"plan":         services.PlanCodeFree,
			"user": identifyUserResponse{
				ExternalID:  payload.User.ID,
				ID:          0,
				DisplayName: payload.User.Name,
				Phone:       payload.User.Phone,
				Locale:      payload.User.Locale,
				Role:        "guest",
			},
			"permissions": map[string]any{
				"pages":      guest.Pages,
				"operations": guest.Operations,
			},
			"token":     "",
			"expiresAt": 0,
		})
		return
	}

	result, err := h.auth.IdentifyUser(c.Request.Context(), services.IdentifyUserRequest{
		ExternalID:   payload.User.ID,
		DisplayName:  payload.User.Name,
		Phone:        payload.User.Phone,
		Locale:       payload.User.Locale,
		ProfileImage: payload.User.ProfilePicURL,
	})
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// 获取用户权限
	permissions, err := h.auth.PermissionsForUser(c.Request.Context(), result.User.ID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	resp := identifyResponse{
		User: identifyUserResponse{
			ExternalID:  result.User.ExternalID,
			ID:          result.User.ID,
			DisplayName: result.User.DisplayName,
			Phone:       result.User.Phone,
			Locale:      result.User.Locale,
			Role:        result.User.Role,
		},
		Permissions:  permissions,
		Token:        result.Token,
		RefreshToken: result.RefreshToken,
		ExpiresAt:    result.ExpiresAt,
	}

	response.Success(c, resp)
}

func (h *AuthHandler) Register(c *gin.Context) {
	var req services.SelfServeRegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	res, err := h.auth.RegisterSelfServe(c.Request.Context(), req)
	if err != nil {
		if writeAuthContractError(c, err) {
			return
		}
		switch {
		case errors.Is(err, services.ErrEmailExists):
			response.Error(c, http.StatusConflict, http.StatusConflict, "Email is already registered")
		case errors.Is(err, services.ErrWeakPassword):
			response.BadRequestError(c, err.Error())
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, formatSelfServeAuthResponse(res))
}

func (h *AuthHandler) Login(c *gin.Context) {
	var req services.SelfServeLoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	res, err := h.auth.LoginWithEmail(c.Request.Context(), req.Email, req.Password)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrInvalidCredentials):
			response.UnauthorizedError(c, "Invalid email or password")
		case errors.Is(err, services.ErrTenantInactive):
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Workspace is inactive")
		default:
			response.InternalServerError(c, h.t(c, "error.internal"), err)
		}
		return
	}

	response.Success(c, formatSelfServeAuthResponse(res))
}

func (h *AuthHandler) BindWhatsApp(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req services.BindWhatsAppRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	res, err := h.auth.BindAuthenticatedWhatsAppAccount(c.Request.Context(), user, req)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrInvalidToken):
			response.UnauthorizedError(c, "Invalid token")
		case errors.Is(err, services.ErrSeatLimitReached):
			c.JSON(http.StatusPaymentRequired, gin.H{
				"code":    "SEAT_LIMIT_REACHED",
				"message": "WhatsApp seat limit reached for your current plan. Please upgrade to add more accounts.",
			})
		case errors.Is(err, services.ErrWhatsAppMismatch):
			c.JSON(http.StatusConflict, gin.H{
				"code":    "WHATSAPP_MISMATCH",
				"message": "This account belongs to another WhatsApp number. Please contact your administrator.",
			})
		case errors.Is(err, services.ErrSeatDisabled):
			c.JSON(http.StatusForbidden, gin.H{
				"code":    "SEAT_DISABLED",
				"message": "The seat of this WhatsApp number is inactive. Please contact your administrator.",
			})
		case errors.Is(err, services.ErrTenantInactive):
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Workspace is inactive")
		default:
			response.BadRequestError(c, err.Error())
		}
		return
	}

	response.Success(c, formatSelfServeAuthResponse(res))
}

func formatSelfServeAuthResponse(res *services.SelfServeAuthResult) gin.H {
	payload := gin.H{
		"user": gin.H{
			"id":            res.User.ID,
			"externalId":    res.User.ExternalID,
			"email":         res.User.Email,
			"displayName":   res.User.DisplayName,
			"phone":         res.User.Phone,
			"locale":        res.User.Locale,
			"role":          res.User.Role,
			"emailVerified": res.User.EmailVerified,
		},
		"tenant": tenantResponse{
			ID:   res.Tenant.ID,
			Code: res.Tenant.Code,
			Name: res.Tenant.Name,
		},
		"token":        res.Token,
		"refreshToken": res.RefreshToken,
		"expiresAt":    res.ExpiresAt,
	}
	if res.AdminToken != "" {
		payload["adminToken"] = res.AdminToken
	}
	if res.Permissions != nil {
		payload["permissions"] = res.Permissions
	}
	if res.Subscription != nil {
		payload["subscription"] = res.Subscription
	}
	return payload
}

func (h *AuthHandler) Permissions(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	permissions, err := h.auth.PermissionsForUser(c.Request.Context(), user.ID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	response.Success(c, permissions)
}

// t translates a key using the locale from the context.
func (h *AuthHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}

type bindToTenantPayload struct {
	TenantCode string `json:"tenantCode" binding:"required"`
}

type bindToTenantResponse struct {
	User         identifyUserResponse             `json:"user"`
	Tenant       tenantResponse                   `json:"tenant"`
	Permissions  *services.ExtensionPermissionSet `json:"permissions"`
	Token        string                           `json:"token"`
	RefreshToken string                           `json:"refreshToken,omitempty"`
	ExpiresAt    int64                            `json:"expiresAt"`
}

type tenantResponse struct {
	ID   uint   `json:"id"`
	Code string `json:"code"`
	Name string `json:"name"`
}

func (h *AuthHandler) BindToTenant(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload bindToTenantPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	result, err := h.auth.BindAuthenticatedUserToTenant(c.Request.Context(), user, payload.TenantCode)
	if errors.Is(err, services.ErrInvalidToken) {
		response.UnauthorizedError(c, "Invalid token")
		return
	}
	if errors.Is(err, services.ErrSeatLimitReached) {
		c.JSON(http.StatusPaymentRequired, gin.H{"code": "SEAT_LIMIT_REACHED", "message": "The destination workspace has reached its WhatsApp seat limit."})
		return
	}
	if errors.Is(err, services.ErrAccountOwnerCannotMove) {
		response.Error(c, http.StatusConflict, http.StatusConflict, "An account owner cannot join another workspace")
		return
	}
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.tenant.notFound"))
		return
	}

	// 获取用户权限
	permissions, err := h.auth.PermissionsForUser(c.Request.Context(), result.User.ID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	resp := bindToTenantResponse{
		User: identifyUserResponse{
			ExternalID:  result.User.ExternalID,
			ID:          result.User.ID,
			DisplayName: result.User.DisplayName,
			Phone:       result.User.Phone,
			Locale:      result.User.Locale,
			Role:        result.User.Role,
		},
		Tenant: tenantResponse{
			ID:   result.Tenant.ID,
			Code: result.Tenant.Code,
			Name: result.Tenant.Name,
		},
		Permissions:  permissions,
		Token:        result.Token,
		RefreshToken: result.RefreshToken,
		ExpiresAt:    result.ExpiresAt,
	}

	response.Success(c, resp)
}

func (h *AuthHandler) GetTenantInfo(c *gin.Context) {
	tenantCode := c.Param("code")
	if tenantCode == "" {
		response.BadRequestError(c, h.t(c, "error.tenant.codeRequired"))
		return
	}

	tenant, err := h.auth.GetTenantByCode(c.Request.Context(), tenantCode)
	if err != nil {
		response.NotFoundError(c, h.t(c, "error.tenant.notFound"))
		return
	}

	resp := tenantResponse{
		ID:   tenant.ID,
		Code: tenant.Code,
		Name: tenant.Name,
	}

	response.Success(c, resp)
}

type refreshTokenResponse struct {
	Token           string `json:"token"`
	RefreshRequired bool   `json:"refreshRequired"` // Indicates if token was refreshed
	ExpiresAt       int64  `json:"expiresAt"`       // Unix timestamp
}

// RefreshToken checks and refreshes the JWT token if needed
func (h *AuthHandler) RefreshToken(c *gin.Context) {
	// Get token from Authorization header
	authHeader := c.GetHeader("Authorization")
	if authHeader == "" {
		response.UnauthorizedError(c, h.t(c, "error.unauthorized"))
		return
	}

	// Extract token (remove "Bearer " prefix)
	tokenString := authHeader
	if len(authHeader) > 7 && authHeader[:7] == "Bearer " {
		tokenString = authHeader[7:]
	}

	// Attempt to refresh token
	newToken, expiresAt, refreshed, err := h.auth.RefreshToken(tokenString)
	if err != nil {
		response.UnauthorizedError(c, h.t(c, "error.unauthorized"))
		return
	}

	resp := refreshTokenResponse{
		Token:           newToken,
		RefreshRequired: refreshed,
		ExpiresAt:       expiresAt,
	}

	response.Success(c, resp)
}

// InspectInvitation shows the holder of an invitation link the workspace and the address.
func (h *AuthHandler) InspectInvitation(c *gin.Context) {
	var req struct {
		Token string `json:"token" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	info, err := h.auth.InspectSeatInvitation(c.Request.Context(), req.Token)
	h.writeInvitation(c, info, err)
}

// AcceptInvitation creates the account of the invited person.
func (h *AuthHandler) AcceptInvitation(c *gin.Context) {
	var req services.AcceptSeatInvitationRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	info, err := h.auth.AcceptSeatInvitation(c.Request.Context(), req)
	h.writeInvitation(c, info, err)
}

func (h *AuthHandler) writeInvitation(c *gin.Context, info *services.SeatInvitationInfo, err error) {
	switch {
	case err == nil:
		response.Success(c, info)
	case writeAuthContractError(c, err):
	case errors.Is(err, services.ErrWeakPassword):
		response.BadRequestError(c, err.Error())
	case errors.Is(err, repositories.ErrDestinationFull):
		c.JSON(http.StatusPaymentRequired, gin.H{
			"code":    "SEAT_LIMIT_REACHED",
			"message": "All seats of this workspace are in use. Please contact your administrator.",
		})
	default:
		response.InternalServerError(c, h.t(c, "error.internal"), err)
	}
}
