package admin

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

const (
	whatsAppOpenAPIBusinessType = "open_api"
)

// WhatsAppMessageHandler 提供 WhatsApp 消息推送的开放 API 接口。
type WhatsAppMessageHandler struct {
	translator          *i18n.Manager
	adminContactService services.AdminContactService
	whatsAppMessageTask services.WhatsAppMessageTaskService
	whatsAppUserPhones  []string // 未指定发送账号时的兜底发送账号（WHATSAPP_DEFAULT_SENDER_PHONES，可多个）
}

func NewWhatsAppMessageHandler(
	translator *i18n.Manager,
	adminContactService services.AdminContactService,
	whatsAppMessageTask services.WhatsAppMessageTaskService,
	whatsAppUserPhones []string,
) *WhatsAppMessageHandler {
	return &WhatsAppMessageHandler{
		translator:          translator,
		adminContactService: adminContactService,
		whatsAppMessageTask: whatsAppMessageTask,
		whatsAppUserPhones:  whatsAppUserPhones,
	}
}

type sendWhatsAppMessageRequest struct {
	Phone   string `json:"phone" binding:"required"`   // 接收者手机号
	Message string `json:"message" binding:"required"` // 消息内容
	UserID  string `json:"userId"`                     // 可选：指定发送账号（用户 id）
}

func (r *sendWhatsAppMessageRequest) normalize() {
	r.Phone = strings.TrimSpace(r.Phone)
	r.Message = strings.TrimSpace(r.Message)
	r.UserID = strings.TrimSpace(r.UserID)
}

func (r sendWhatsAppMessageRequest) validate() error {
	if r.Phone == "" {
		return errors.New("phone is required")
	}
	if r.Message == "" {
		return errors.New("message is required")
	}
	return nil
}

// Send 推送 WhatsApp 消息：
//   - 接收者存在于系统时返回消息任务 taskId；
//   - 接收者不存在时返回 404 错误。
func (h *WhatsAppMessageHandler) Send(c *gin.Context) {
	if !h.requireAdminAPIKey(c) {
		return
	}

	var req sendWhatsAppMessageRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}
	req.normalize()
	if err := req.validate(); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	// 校验接收者存在于系统中（支持租户范围隔离）
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	receiverID, err := h.adminContactService.FindWhatsAppUserIDByPhone(c.Request.Context(), tenantID, req.Phone)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}
	if receiverID == nil {
		response.NotFoundError(c, "user not found for phone")
		return
	}

	// 解析发送账号：请求指定优先，否则回退当前租户（或全局）配置的默认发送账号
	senderUserID, alternateUserIDs, err := h.resolveSender(c, tenantID, req.UserID)
	if err != nil {
		if strings.Contains(err.Error(), "access denied") {
			response.Error(c, http.StatusForbidden, http.StatusForbidden, "Tenant access denied")
			return
		}
		response.BadRequestError(c, err.Error())
		return
	}

	chatID := openAPIPhoneToJID(req.Phone)
	task, err := h.whatsAppMessageTask.EnqueueTextMessage(c.Request.Context(), senderUserID, alternateUserIDs, chatID, req.Message, "", whatsAppOpenAPIBusinessType, 0)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{
		"taskId": task.ID,
		"chatId": chatID,
	})
}

// resolveSender 解析发送账号：请求指定 userId 时直接使用，并以全部配置手机号查询出的
// 账号作为备用；否则使用配置手机号中第一个能匹配到账号的手机号作为主账号，其余账号作为备用。
func (h *WhatsAppMessageHandler) resolveSender(c *gin.Context, tenantID *uint, requestedUserID string) (string, string, error) {
	configuredUserIDs := h.resolveConfiguredUserIDs(c, tenantID)
	if requestedUserID != "" {
		if tenantID != nil {
			parsedID, err := strconv.ParseUint(requestedUserID, 10, 64)
			if err != nil || parsedID == 0 {
				return "", "", errors.New("invalid userId")
			}
			belongs, err := h.adminContactService.WhatsAppUserBelongsToTenant(c.Request.Context(), uint(parsedID), *tenantID)
			if err != nil {
				return "", "", err
			}
			if !belongs {
				return "", "", errors.New("tenant access denied for userId")
			}
		}
		return requestedUserID, strings.Join(configuredUserIDs, ","), nil
	}
	if len(configuredUserIDs) == 0 {
		return "", "", errors.New("sender user not specified: provide userId or configure default sender phone")
	}
	primaryUserID := configuredUserIDs[0]
	alternateUserIDs := make([]string, 0, len(configuredUserIDs))
	for _, userID := range configuredUserIDs[1:] {
		if userID == primaryUserID {
			continue
		}
		alternateUserIDs = append(alternateUserIDs, userID)
	}
	return primaryUserID, strings.Join(alternateUserIDs, ","), nil
}

// resolveConfiguredUserIDs 按配置顺序把 WHATSAPP_DEFAULT_SENDER_PHONES 中的手机号解析成账号 id，
// 跳过未匹配到账号的手机号并按账号去重。
func (h *WhatsAppMessageHandler) resolveConfiguredUserIDs(c *gin.Context, tenantID *uint) []string {
	userIDs := make([]string, 0, len(h.whatsAppUserPhones))
	seen := make(map[string]struct{}, len(h.whatsAppUserPhones))
	for _, phone := range h.whatsAppUserPhones {
		senderID, err := h.adminContactService.FindWhatsAppUserIDByPhone(c.Request.Context(), tenantID, phone)
		if err != nil {
			continue
		}
		if senderID == nil {
			continue
		}
		userID := fmt.Sprintf("%d", *senderID)
		if _, exists := seen[userID]; exists {
			continue
		}
		seen[userID] = struct{}{}
		userIDs = append(userIDs, userID)
	}
	return userIDs
}

func (h *WhatsAppMessageHandler) requireAdminAPIKey(c *gin.Context) bool {
	if strings.TrimSpace(c.GetHeader("X-Admin-API-Key")) == "" {
		response.UnauthorizedError(c, "X-Admin-API-Key is required")
		return false
	}
	if _, ok := middleware.GetAdminAPIKey(c); !ok {
		response.UnauthorizedError(c, "Valid X-Admin-API-Key is required")
		return false
	}
	return true
}

func (h *WhatsAppMessageHandler) t(c *gin.Context, key string) string {
	if h.translator == nil {
		return key
	}
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}

// openAPIPhoneToJID 将手机号转换为 WhatsApp JID（如 6580844907@c.us）。
func openAPIPhoneToJID(phone string) string {
	var digits strings.Builder
	for _, r := range strings.TrimSpace(phone) {
		if r >= '0' && r <= '9' {
			digits.WriteRune(r)
		}
	}
	return fmt.Sprintf("%s@c.us", digits.String())
}
