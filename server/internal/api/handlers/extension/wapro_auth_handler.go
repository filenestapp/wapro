package extension

import (
	"context"
	"crypto/rand"
	"fmt"
	"log"
	"math/big"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
	"github.com/wa-plus/wa-plus-extension/server/internal/websocket"
	"gorm.io/gorm"
)

// WaproAuthHandler manages authentication for wapro-app
type WaproAuthHandler struct {
	db        *gorm.DB
	auth      *services.AuthService
	translator *i18n.Manager
	wsHandler *websocket.Handler
	redis     *redis.Client
	AbstractHandler
}

// NewWaproAuthHandler creates a new WaproAuthHandler
func NewWaproAuthHandler(
	db *gorm.DB,
	auth *services.AuthService,
	translator *i18n.Manager,
	wsHandler *websocket.Handler,
	redis *redis.Client,
) *WaproAuthHandler {
	return &WaproAuthHandler{
		db:         db,
		auth:       auth,
		translator: translator,
		wsHandler:  wsHandler,
		redis:      redis,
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

// SendOTP sends OTP to user's WhatsApp
func (h *WaproAuthHandler) SendOTP(c *gin.Context) {
	var req sendOtpRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Step 1: Convert phone to phone@c.us format
	phoneJID := h.convertPhoneToJID(req.Phone)
	log.Printf("[WaproAuth] Sending OTP to %s (converted from %s)", phoneJID, req.Phone)

	// Step 2: Find userId by phone
	user, err := h.findUserByPhone(req.Phone)
	if err != nil {
		log.Printf("[WaproAuth] User not found for phone %s: %v", req.Phone, err)
		response.NotFoundError(c, "User not found. Please ensure your WhatsApp is connected.")
		return
	}

	userIDStr := fmt.Sprintf("%d", user.ID)
	log.Printf("[WaproAuth] Found user %s for phone %s", userIDStr, req.Phone)

	// Step 3: Check WebSocket connection
	if !h.isUserConnected(userIDStr) {
		log.Printf("[WaproAuth] User %s is not connected via WebSocket", userIDStr)
		response.BadRequestError(c, "Your WhatsApp is not connected. Please open the extension first.")
		return
	}

	// Step 4: Send OTP via WhatsApp command
	otpCode, err := h.generateOTP()
	if err != nil {
		log.Printf("[WaproAuth] Failed to generate OTP for user %s: %v", userIDStr, err)
		response.InternalServerError(c, "Failed to prepare OTP. Please try again.", err)
		return
	}
	err = h.sendOTPToWhatsApp(userIDStr, user.Phone, otpCode)
	if err != nil {
		log.Printf("[WaproAuth] Failed to send OTP to user %s: %v", userIDStr, err)
		response.InternalServerError(c, "Failed to send OTP. Please try again.", err)
		return
	}

	// Step 5: Store OTP in cache (simple implementation using user's metadata)
	// In production, use Redis or proper cache
	err = h.storeOTP(userIDStr, otpCode)
	if err != nil {
		log.Printf("[WaproAuth] Failed to store OTP for user %s: %v", userIDStr, err)
		response.InternalServerError(c, "Failed to prepare OTP. Please try again.", err)
		return
	}

	log.Printf("[WaproAuth] OTP sent successfully to user %s", userIDStr)
	response.Success(c, sendOtpResponse{
		Message: "OTP sent to your WhatsApp. Please check your messages.",
	})
}

// VerifyOTP verifies OTP and generates JWT token
func (h *WaproAuthHandler) VerifyOTP(c *gin.Context) {
	var req verifyOtpRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// Step 1: Find user by phone
	user, err := h.findUserByPhone(req.Phone)
	if err != nil {
		log.Printf("[WaproAuth] User not found for phone %s: %v", req.Phone, err)
		response.NotFoundError(c, "User not found")
		return
	}

	userIDStr := fmt.Sprintf("%d", user.ID)
	log.Printf("[WaproAuth] Verifying OTP for user %s", userIDStr)

	// Step 2: Verify OTP
	storedOTP, err := h.getStoredOTP(userIDStr)
	if err != nil {
		log.Printf("[WaproAuth] Failed to get stored OTP for user %s: %v", userIDStr, err)
		response.BadRequestError(c, "OTP expired or invalid. Please request a new one.")
		return
	}

	if storedOTP != req.Code {
		attempts, attemptErr := h.incrementOTPAttempts(userIDStr)
		if attemptErr == nil && attempts >= 5 {
			_ = h.clearOTP(userIDStr)
			log.Printf("[WaproAuth] OTP locked after %d failed attempts for user %s", attempts, userIDStr)
			response.Error(c, http.StatusTooManyRequests, http.StatusTooManyRequests, "Too many failed OTP attempts. Please request a new code.")
			return
		}
		log.Printf("[WaproAuth] Invalid OTP for user %s", userIDStr)
		response.BadRequestError(c, "Invalid OTP code")
		return
	}

	// Step 3: Generate JWT token
	token, expiresAt, err := h.auth.GenerateTokenWithExpiry(user.ID, user.TenantID)
	if err != nil {
		log.Printf("[WaproAuth] Failed to generate token for user %s: %v", userIDStr, err)
		response.InternalServerError(c, "Failed to generate token", err)
		return
	}

	// Step 4: Clear OTP and attempt counter after successful verification
	if err := h.clearOTP(userIDStr); err != nil {
		log.Printf("[WaproAuth] Failed to clear OTP for user %s: %v", userIDStr, err)
	}
	_ = h.clearOTPAttempts(userIDStr)

	log.Printf("[WaproAuth] User %s verified successfully, token generated", userIDStr)
	response.Success(c, verifyOtpResponse{
		Token:     token,
		ExpiresAt: expiresAt,
	})
}

// Helper methods

func (h *WaproAuthHandler) convertPhoneToJID(phone string) string {
	// Remove all non-digit characters
	var result strings.Builder
	for _, r := range phone {
		if r >= '0' && r <= '9' {
			result.WriteRune(r)
		}
	}

	phone = result.String()
	return fmt.Sprintf("%s@c.us", phone)
}

func (h *WaproAuthHandler) findUserByPhone(phone string) (*models.User, error) {
	// Normalize phone number
	phone = strings.TrimSpace(phone)
	if strings.HasPrefix(phone, "+") {
		phone = phone[1:]
	}

	var user models.User
	err := h.db.Where("phone = ?", phone).First(&user).Error
	if err != nil {
		return nil, err
	}

	return &user, nil
}

func (h *WaproAuthHandler) isUserConnected(userID string) bool {
	hub := h.wsHandler.GetHub()
	if hub == nil {
		log.Printf("[WaproAuth] Hub is nil")
		return false
	}

	userClients := hub.GetUserClients(userID)
	connected := len(userClients) > 0

	log.Printf("[WaproAuth] User %s connection status: %v (%d clients)", userID, connected, len(userClients))
	return connected
}

func (h *WaproAuthHandler) generateOTP() (string, error) {
	max := big.NewInt(1000000)
	n, err := rand.Int(rand.Reader, max)
	if err != nil {
		return "", fmt.Errorf("failed to generate cryptographic OTP: %w", err)
	}

	return fmt.Sprintf("%06d", n.Int64()), nil
}

func (h *WaproAuthHandler) sendOTPToWhatsApp(userID, phone, otp string) error {
	chatId := fmt.Sprintf("%s@c.us", phone)

	commandPayload := map[string]interface{}{
		"userId":    userID,
		"namespace": "chat",
		"function":  "sendTextMessage",
		"params": map[string]interface{}{
			"chatId": chatId,
			"text":   fmt.Sprintf("Your Wapro verification code is: %s\n\nThis code will expire in 5 minutes.", otp),
		},
	}

	log.Printf("[WaproAuth] Sending OTP via WhatsApp to user %s", userID)

	// CRITICAL: Use direct method call instead of HTTP to avoid authentication issues
	// Since we're in the same process, bypass HTTP layer entirely
	_, err := h.wsHandler.SendRequestToUserAndWait(
		userID,
		"POST:/whatsapp/cmd",
		map[string]interface{}{
			"namespace": commandPayload["namespace"],
			"function":  commandPayload["function"],
			"params":    commandPayload["params"],
		},
	)

	if err != nil {
		return fmt.Errorf("WhatsApp command execution failed: %w", err)
	}

	log.Printf("[WaproAuth] WhatsApp command executed successfully")
	return nil
}

func (h *WaproAuthHandler) storeOTP(userID, otp string) error {
	if h.redis == nil {
		log.Printf("[WaproAuth] Redis not available, OTP not stored for user %s", userID)
		return fmt.Errorf("redis not available")
	}

	ctx := context.Background()
	key := fmt.Sprintf("otp:%s", userID)

	// Store OTP with 5 minutes expiration
	err := h.redis.Set(ctx, key, otp, 5*time.Minute).Err()
	if err != nil {
		log.Printf("[WaproAuth] Failed to store OTP for user %s: %v", userID, err)
		return err
	}

	log.Printf("[WaproAuth] OTP stored for user %s, expires in 5 minutes", userID)
	return nil
}

func (h *WaproAuthHandler) getStoredOTP(userID string) (string, error) {
	if h.redis == nil {
		return "", fmt.Errorf("redis not available")
	}

	ctx := context.Background()
	key := fmt.Sprintf("otp:%s", userID)

	otp, err := h.redis.Get(ctx, key).Result()
	if err == redis.Nil {
		return "", fmt.Errorf("OTP not found or expired for user %s", userID)
	}
	if err != nil {
		log.Printf("[WaproAuth] Failed to get OTP for user %s: %v", userID, err)
		return "", err
	}

	return otp, nil
}

func (h *WaproAuthHandler) clearOTP(userID string) error {
	if h.redis == nil {
		return nil // Redis not available, skip cleanup
	}

	ctx := context.Background()
	key := fmt.Sprintf("otp:%s", userID)

	err := h.redis.Del(ctx, key).Err()
	if err != nil {
		log.Printf("[WaproAuth] Failed to clear OTP for user %s: %v", userID, err)
		return err
	}

	log.Printf("[WaproAuth] OTP cleared for user %s", userID)
	return nil
}

func (h *WaproAuthHandler) incrementOTPAttempts(userID string) (int64, error) {
	if h.redis == nil {
		return 0, fmt.Errorf("redis not available")
	}
	ctx := context.Background()
	key := fmt.Sprintf("otp_attempts:%s", userID)
	count, err := h.redis.Incr(ctx, key).Result()
	if err != nil {
		return 0, err
	}
	if count == 1 {
		_ = h.redis.Expire(ctx, key, 5*time.Minute).Err()
	}
	return count, nil
}

func (h *WaproAuthHandler) clearOTPAttempts(userID string) error {
	if h.redis == nil {
		return nil
	}
	return h.redis.Del(context.Background(), fmt.Sprintf("otp_attempts:%s", userID)).Err()
}

// t translates a key using the locale from the context
func (h *WaproAuthHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}
