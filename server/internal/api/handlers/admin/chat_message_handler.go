package admin

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type AdminChatMessageHandler struct {
	service             services.CloudChatMessageService
	contactService      services.CloudContactService
	callLogService      services.CloudCallLogService
	adminContactService services.AdminContactService
	translator          *i18n.Manager
}

func NewAdminChatMessageHandler(service services.CloudChatMessageService, contactService services.CloudContactService, callLogService services.CloudCallLogService, adminContactService services.AdminContactService, translator *i18n.Manager) *AdminChatMessageHandler {
	return &AdminChatMessageHandler{
		service:             service,
		contactService:      contactService,
		callLogService:      callLogService,
		adminContactService: adminContactService,
		translator:          translator,
	}
}

func (h *AdminChatMessageHandler) ListMessages(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "50"))
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 50
	}

	var messages []services.CloudChatMessageDTO
	var total int64
	var err error

	if tenantID != nil {
		tenant := &models.Tenant{BaseModel: models.BaseModel{ID: *tenantID}}
		messages, total, err = h.service.List(c.Request.Context(), tenant, page, pageSize)
	} else {
		// If no tenant specified, return empty result
		messages, total, err = h.service.List(c.Request.Context(), nil, page, pageSize)
	}

	if err != nil {
		response.InternalServerError(c, h.t(c, "error.message.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, messages, page, pageSize, total)
}

func (h *AdminChatMessageHandler) GetChatList(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "50"))
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 50
	}

	var chats []services.ChatListDTO
	var total int64
	var err error

	if tenantID != nil {
		chats, total, err = h.service.GetChatList(c.Request.Context(), *tenantID, page, pageSize)
	} else {
		// If no tenant specified, return empty result
		chats, total, err = h.service.GetChatList(c.Request.Context(), 0, page, pageSize)
		total = 0
	}

	if err != nil {
		response.InternalServerError(c, h.t(c, "error.message.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, chats, page, pageSize, total)
}

func (h *AdminChatMessageHandler) GetMessagesByChatID(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "100"))
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	chatID := c.Param("chatId")

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 200 {
		pageSize = 100
	}

	if chatID == "" {
		response.BadRequestError(c, "chatId is required")
		return
	}
	startTimestamp, endTimestamp, rangeErr := parseAdminMessageTimestampRange(c)
	if rangeErr != nil {
		response.BadRequestError(c, rangeErr.Error())
		return
	}

	if !h.ensureScopedContactAccess(c, tenantID, chatID) {
		return
	}

	var messages []services.CloudChatMessageDTO
	var total int64
	var err error

	if tenantID != nil {
		messages, total, err = h.service.GetByChatID(c.Request.Context(), *tenantID, chatID, page, pageSize, services.ChatTimestampRange{
			StartTimestamp: startTimestamp,
			EndTimestamp:   endTimestamp,
		})
	} else {
		// If no tenant specified, return empty result
		messages, total, err = h.service.GetByChatID(c.Request.Context(), 0, chatID, page, pageSize, services.ChatTimestampRange{
			StartTimestamp: startTimestamp,
			EndTimestamp:   endTimestamp,
		})
		total = 0
	}

	if err != nil {
		response.InternalServerError(c, h.t(c, "error.message.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, messages, page, pageSize, total)
}

func (h *AdminChatMessageHandler) GetGroupMessagesByChatID(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "100"))
	chatID := strings.TrimSpace(c.Query("chatId"))
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 200 {
		pageSize = 100
	}
	if chatID == "" {
		response.BadRequestError(c, "chatId is required")
		return
	}
	if !strings.HasSuffix(chatID, "@g.us") {
		response.BadRequestError(c, "chatId must be a group chat id ending with @g.us")
		return
	}

	startTimestamp, endTimestamp, err := parseAdminMessageDateRange(c.Query("startDate"), c.Query("endDate"))
	if err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	var scopedTenantID uint
	if tenantID != nil {
		scopedTenantID = *tenantID
	}

	messages, total, err := h.service.GetGroupMessagesByChatIDAndDateRange(c.Request.Context(), scopedTenantID, chatID, startTimestamp, endTimestamp, page, pageSize)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.message.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, messages, page, pageSize, total)
}

// SearchGroupMessages searches every group chat of the tenant for messages containing the keyword
// inside a mandatory date range, returning each hit with its related messages (quoted and
// referencing) or, when no related message exists, the 10 messages preceding it in the same group.
func (h *AdminChatMessageHandler) SearchGroupMessages(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "100"))
	keyword := strings.TrimSpace(c.Query("keyword"))
	if keyword == "" {
		keyword = services.DefaultGroupMessageSearchKeyword
	}
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 200 {
		pageSize = 100
	}

	startRaw := strings.TrimSpace(c.Query("startDate"))
	endRaw := strings.TrimSpace(c.Query("endDate"))
	if startRaw == "" || endRaw == "" {
		response.BadRequestError(c, "startDate and endDate are required")
		return
	}

	startTimestamp, endTimestamp, err := parseAdminMessageDateRange(startRaw, endRaw)
	if err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	var scopedTenantID uint
	if tenantID != nil {
		scopedTenantID = *tenantID
	}

	items, total, err := h.service.SearchGroupMessagesByKeyword(c.Request.Context(), scopedTenantID, keyword, startTimestamp, endTimestamp, page, pageSize)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.message.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, items, page, pageSize, total)
}

func (h *AdminChatMessageHandler) RebuildChatList(c *gin.Context) {
	userIDStr := c.Query("userId")
	chatID := c.Query("chatId")

	if userIDStr == "" {
		response.BadRequestError(c, "userId is required")
		return
	}

	userID, parseErr := strconv.Atoi(userIDStr)
	if parseErr != nil {
		response.BadRequestError(c, "Invalid userId")
		return
	}

	user := &models.User{
		BaseModel: models.BaseModel{ID: uint(userID)},
	}

	// Call RebuildChatList with optional chatID parameter
	var err error
	if chatID != "" {
		err = h.service.RebuildChatList(c.Request.Context(), user, chatID)
	} else {
		err = h.service.RebuildChatList(c.Request.Context(), user)
	}

	if err != nil {
		response.InternalServerError(c, h.t(c, "error.message.rebuildFailed"), err)
		return
	}

	response.Success(c, gin.H{
		"message": "Chat list rebuilt successfully",
		"chatId":  chatID,
	})
}

func (h *AdminChatMessageHandler) GetMessagesByContactExternalId(c *gin.Context) {
	userIDStr := c.Query("userId")
	contactExternalId := c.Query("contactExternalId")
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "20"))
	previewTimestamp, _ := strconv.ParseInt(c.DefaultQuery("previewTimestamp", "0"), 10, 64)
	previewMessageID := c.Query("previewMessageId")

	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	if userIDStr == "" {
		response.BadRequestError(c, "userId is required")
		return
	}

	if contactExternalId == "" {
		response.BadRequestError(c, "contactExternalId is required")
		return
	}

	userID, parseErr := strconv.Atoi(userIDStr)
	if parseErr != nil {
		response.BadRequestError(c, "Invalid userId")
		return
	}
	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}
	found, err := userInTenant(c, h.adminContactService, uint(userID), tenantID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.message.listFailed"), err)
		return
	}
	if !found {
		response.SuccessWithPagination(c, []services.CloudChatMessageDTO{}, page, pageSize, 0)
		return
	}
	logger.PrintContent("Contact messages: userId=%d contactExternalId=%q page=%d pageSize=%d", userID, contactExternalId, page, pageSize)

	// Create user object
	user := &models.User{
		BaseModel: models.BaseModel{ID: uint(userID)},
	}

	messages, total, err := h.service.GetByChatIDByUser(c.Request.Context(), user, contactExternalId, page, pageSize, 0, 0, services.ChatPreviewHint{
		Timestamp: previewTimestamp,
		MessageID: previewMessageID,
	})
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.message.listFailed"), err)
		return
	}

	response.SuccessWithPagination(c, messages, page, pageSize, total)
}

func (h *AdminChatMessageHandler) GetMessagesByPhone(c *gin.Context) {
	phone := strings.TrimSpace(c.Query("phone"))
	if phone == "" {
		response.BadRequestError(c, "phone is required")
		return
	}

	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}

	startTimestamp, endTimestamp, err := parseAdminMessageDateRange(c.Query("startDate"), c.Query("endDate"))
	if err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	user, err := h.adminContactService.FindWhatsAppUserByPhone(c.Request.Context(), tenantID, phone)
	if err != nil {
		response.InternalServerError(c, "failed to find WhatsApp user by phone", err)
		return
	}
	if user == nil {
		response.Success(c, services.PhoneChatMessagesResult{
			Phone:    phone,
			Dates:    map[string]map[string]services.PhoneChatMessagesEntry{},
			CallLogs: map[string]map[string]services.PhoneChatCallLogsEntry{},
		})
		return
	}

	contacts, err := h.contactService.ListContactsByUser(c.Request.Context(), user, services.ContactFilter{})
	if err != nil {
		response.InternalServerError(c, "failed to list contacts for WhatsApp user", err)
		return
	}

	data, err := h.service.GetMessagesByContactsAndDateRange(c.Request.Context(), contacts, startTimestamp, endTimestamp)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.message.listFailed"), err)
		return
	}
	data.Phone = phone
	data.UserID = user.ID
	if h.callLogService != nil {
		callLogs, err := h.callLogService.ListByUserAndDateRange(c.Request.Context(), user, startTimestamp, endTimestamp)
		if err != nil {
			response.InternalServerError(c, "failed to list call logs for WhatsApp user", err)
			return
		}
		services.AddCallLogsToPhoneChatMessagesResult(&data, contacts, callLogs, user.ID)
	}

	response.Success(c, data)
}

func (h *AdminChatMessageHandler) GetMessagesByContactPhone(c *gin.Context) {
	phone := strings.TrimSpace(c.Query("phone"))
	if phone == "" {
		response.BadRequestError(c, "phone is required")
		return
	}

	tenantID, ok := resolveScopedTenantID(c, c.Query("tenantId"))
	if !ok {
		return
	}

	startTimestamp, endTimestamp, err := parseAdminMessageTimestampRange(c)
	if err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	contacts, err := h.adminContactService.FindChatContactsByPhone(c.Request.Context(), tenantID, phone)
	if err != nil {
		response.InternalServerError(c, "failed to find chat contacts by phone", err)
		return
	}
	if len(contacts) == 0 {
		response.Success(c, services.PhoneChatMessagesResult{
			Phone:    phone,
			Dates:    map[string]map[string]services.PhoneChatMessagesEntry{},
			CallLogs: map[string]map[string]services.PhoneChatCallLogsEntry{},
		})
		return
	}

	data, err := h.service.GetMessagesByContactsAndDateRange(c.Request.Context(), contacts, startTimestamp, endTimestamp)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.message.listFailed"), err)
		return
	}
	data.Phone = phone
	if data.CallLogs == nil {
		data.CallLogs = map[string]map[string]services.PhoneChatCallLogsEntry{}
	}

	response.Success(c, data)
}

func (h *AdminChatMessageHandler) ensureScopedContactAccess(c *gin.Context, tenantID *uint, chatID string) bool {
	scope, ok := middleware.GetAdminScope(c)
	if !ok || scope.IsSuperAdmin || tenantID == nil {
		return true
	}

	tenant := &models.Tenant{BaseModel: models.BaseModel{ID: *tenantID}}
	if _, err := h.contactService.GetContact(c.Request.Context(), tenant, chatID); err != nil {
		if errors.Is(err, services.ErrCloudContactNotFound) {
			response.ForbiddenError(c, "chatId is not available in current tenant contacts")
			return false
		}
		response.InternalServerError(c, "failed to verify chat contact access", err)
		return false
	}
	return true
}

func (h *AdminChatMessageHandler) TestContactMessagesEndpoint(c *gin.Context) {
	response.Success(c, gin.H{
		"message":  "Contact messages endpoint is working",
		"endpoint": "/admin/chat-messages/contact-messages",
		"debug":    "This is a test endpoint to verify routing",
	})
}

func parseAdminMessageTimestampRange(c *gin.Context) (int64, int64, error) {
	startRaw := strings.TrimSpace(c.Query("startTimestamp"))
	endRaw := strings.TrimSpace(c.Query("endTimestamp"))
	if startRaw == "" && endRaw == "" {
		return parseAdminMessageDateRange(c.Query("startDate"), c.Query("endDate"))
	}

	start, err := parseAdminMessageDate(startRaw, false)
	if err != nil {
		return 0, 0, fmt.Errorf("invalid startTimestamp")
	}
	end, err := parseAdminMessageDate(endRaw, false)
	if err != nil {
		return 0, 0, fmt.Errorf("invalid endTimestamp")
	}
	if start > 0 && end > 0 && start > end {
		return 0, 0, fmt.Errorf("startTimestamp must be before endTimestamp")
	}
	return start, end, nil
}

// t translates a key using the locale from the context.
func (h *AdminChatMessageHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}

func parseAdminMessageDateRange(startDate, endDate string) (int64, int64, error) {
	start, err := parseAdminMessageDate(strings.TrimSpace(startDate), false)
	if err != nil {
		return 0, 0, fmt.Errorf("invalid startDate")
	}
	end, err := parseAdminMessageDate(strings.TrimSpace(endDate), true)
	if err != nil {
		return 0, 0, fmt.Errorf("invalid endDate")
	}
	if start > 0 && end > 0 && start > end {
		return 0, 0, fmt.Errorf("startDate must be before endDate")
	}
	return start, end, nil
}

func parseAdminMessageDate(value string, endOfDay bool) (int64, error) {
	if value == "" {
		return 0, nil
	}
	if parsed, err := time.Parse(time.RFC3339, value); err == nil {
		return parsed.Unix(), nil
	}
	if parsed, err := time.ParseInLocation("2006-01-02", value, time.Local); err == nil {
		if endOfDay {
			parsed = parsed.Add(24*time.Hour - time.Second)
		}
		return parsed.Unix(), nil
	}
	if parsed, err := strconv.ParseInt(value, 10, 64); err == nil {
		if parsed > 1_000_000_000_000 {
			return parsed / 1000, nil
		}
		return parsed, nil
	}
	return 0, fmt.Errorf("invalid date")
}
