package extension

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/google/uuid"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
	"github.com/wa-plus/wa-plus-extension/server/internal/websocket"
	"gorm.io/gorm"
)

// WaproAuthHandler manages authentication for wapro-app.
type WaproAuthHandler struct {
	db        *gorm.DB
	auth      *services.AuthService
	wsHandler *websocket.Handler
	redis     *redis.Client
	AbstractHandler
}

func NewWaproAuthHandler(db *gorm.DB, auth *services.AuthService, translator *i18n.Manager, wsHandler *websocket.Handler, redis *redis.Client) *WaproAuthHandler {
	return &WaproAuthHandler{
		db: db, auth: auth, wsHandler: wsHandler, redis: redis,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

type sendOtpRequest struct {
	Phone string `json:"phone" binding:"required"`
}

type sendOtpResponse struct {
	Message string `json:"message"`
}

type verifyOtpRequest struct {
	Phone string `json:"phone" binding:"required"`
	Code  string `json:"code" binding:"required"`
}

type verifyOtpResponse struct {
	Token     string `json:"token"`
	ExpiresAt int64  `json:"expiresAt"`
}

const whatsappOTPDuration = 5 * time.Minute

// Store the attempt counter with the proof so a replacement resets both atomically.
var issueWhatsAppOTP = redis.NewScript(`
redis.call("HSET", KEYS[1], "code", ARGV[1], "issuance", ARGV[2], "ready", 0, "attempts", 0)
redis.call("PEXPIRE", KEYS[1], ARGV[3])
return 1
`)

var activateWhatsAppOTP = redis.NewScript(`
if redis.call("HGET", KEYS[1], "issuance") ~= ARGV[1] then return 0 end
redis.call("HSET", KEYS[1], "ready", 1)
redis.call("PEXPIRE", KEYS[1], ARGV[2])
return 1
`)

var consumeWhatsAppOTP = redis.NewScript(`
if redis.call("HGET", KEYS[1], "ready") ~= "1" then return 0 end
local code = redis.call("HGET", KEYS[1], "code")
if not code then return 0 end
if code == ARGV[1] then
  redis.call("DEL", KEYS[1])
  return 1
end
if redis.call("HINCRBY", KEYS[1], "attempts", 1) >= 5 then
  redis.call("DEL", KEYS[1])
  return 3
end
return 2
`)

func (h *WaproAuthHandler) SendOTP(c *gin.Context) {
	var req sendOtpRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	ctx := c.Request.Context()
	user, err := h.findUserByPhone(ctx, req.Phone)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		response.NotFoundError(c, "User not found. Please ensure your WhatsApp is connected.")
		return
	}
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	if h.wsHandler == nil || !h.wsHandler.IsUserOnline(strconv.FormatUint(uint64(user.ID), 10)) {
		response.BadRequestError(c, "Your WhatsApp is not connected. Please open the extension first.")
		return
	}
	if h.redis == nil {
		response.InternalServerError(c, "Failed to prepare OTP. Please try again.", nil)
		return
	}
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		response.InternalServerError(c, "Failed to prepare OTP. Please try again.", err)
		return
	}
	code := fmt.Sprintf("%06d", n.Int64())
	issuance := uuid.NewString()
	keys := []string{whatsappOTPKey(user)}
	if err := issueWhatsAppOTP.Run(ctx, h.redis, keys, code, issuance, whatsappOTPDuration.Milliseconds()).Err(); err != nil {
		response.InternalServerError(c, "Failed to prepare OTP. Please try again.", nil)
		return
	}
	_, err = h.wsHandler.SendWhatsAppCommandForUser(ctx, user, map[string]interface{}{
		"namespace": "chat",
		"function":  "sendTextMessage",
		"params": map[string]interface{}{
			"chatId": user.Phone + "@c.us",
			"text":   fmt.Sprintf("Your Wapro verification code is: %s\n\nThis code will expire in 5 minutes.", code),
		},
	})
	if err != nil {
		response.InternalServerError(c, "Failed to send OTP. Please try again.", err)
		return
	}
	if active, err := activateWhatsAppOTP.Run(ctx, h.redis, keys, issuance, whatsappOTPDuration.Milliseconds()).Int(); err != nil || active != 1 {
		response.InternalServerError(c, "Failed to prepare OTP. Please try again.", nil)
		return
	}
	response.Success(c, sendOtpResponse{Message: "OTP sent to your WhatsApp. Please check your messages."})
}

func (h *WaproAuthHandler) VerifyOTP(c *gin.Context) {
	var req verifyOtpRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	ctx := c.Request.Context()
	user, err := h.findUserByPhone(ctx, req.Phone)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		response.NotFoundError(c, "User not found")
		return
	}
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	const (
		invalid = "OTP expired or invalid. Please request a new one."
		// The code is used up, or it is not known whether it is.
		failed = "Something went wrong. Please request a new code."
	)
	if h.redis == nil {
		response.BadRequestError(c, invalid)
		return
	}
	result, err := consumeWhatsAppOTP.Run(ctx, h.redis, []string{whatsappOTPKey(user)}, req.Code).Int()
	if err != nil {
		response.InternalServerError(c, failed, err)
		return
	}
	if result == 0 {
		response.BadRequestError(c, invalid)
		return
	}
	switch result {
	case 3:
		response.Error(c, http.StatusTooManyRequests, http.StatusTooManyRequests, "Too many failed OTP attempts. Please request a new code.")
		return
	case 2:
		response.BadRequestError(c, "Invalid OTP code")
		return
	}
	if result != 1 {
		response.BadRequestError(c, invalid)
		return
	}

	token, expiresAt, err := h.auth.IssueWhatsAppLoginToken(ctx, user)
	if errors.Is(err, services.ErrInvalidToken) {
		response.BadRequestError(c, invalid)
		return
	}
	if err != nil {
		response.InternalServerError(c, failed, err)
		return
	}
	response.Success(c, verifyOtpResponse{Token: token, ExpiresAt: expiresAt})
}

func (h *WaproAuthHandler) findUserByPhone(ctx context.Context, phone string) (*models.User, error) {
	phone = strings.TrimPrefix(strings.TrimSpace(phone), "+")
	var user models.User
	err := h.db.WithContext(ctx).Where("phone = ? AND status = ?", phone, "active").First(&user).Error
	return &user, err
}

// Legacy entries have no authenticated issuance version and expire on their
// existing TTL. A new credential or binding has its own proof and attempt budget.
func whatsappOTPKey(user *models.User) string {
	scope := fmt.Sprintf("%d:%d:%d:%q:%q", user.ID, user.TenantID, user.CredentialVersion, user.ExternalID, user.Phone)
	return fmt.Sprintf("whatsapp-otp:%x", sha256.Sum256([]byte(scope)))
}
