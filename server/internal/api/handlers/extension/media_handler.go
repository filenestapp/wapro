package extension

import (
	"encoding/json"
	"errors"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type WhatsAppContactId struct {
	Server     string `json:"server"`
	User       string `json:"user"`
	Serialized string `json:"_serialized"`
}

// ChatId 可以处理字符串和对象两种格式
type ChatId struct {
	*WhatsAppContactId
	String string
}

// UnmarshalJSON 自定义 JSON 解析，支持字符串和对象两种格式
func (c *ChatId) UnmarshalJSON(data []byte) error {
	// 尝试解析为字符串
	var str string
	if err := json.Unmarshal(data, &str); err == nil {
		c.String = str
		c.WhatsAppContactId = nil
		return nil
	}

	// 尝试解析为对象
	var obj WhatsAppContactId
	if err := json.Unmarshal(data, &obj); err == nil {
		c.WhatsAppContactId = &obj
		c.String = obj.Serialized
		return nil
	}

	return json.Unmarshal(data, &str) // 返回原始错误
}

// Helper function to extract ChatId as string from ChatId type
func getChatIdFromPayload(chatId *ChatId) *string {
	if chatId == nil {
		return nil
	}
	return &chatId.String
}

type MediaHandler struct {
	service    services.CloudMediaService
	translator *i18n.Manager
	AbstractHandler
}

func NewMediaHandler(service services.CloudMediaService, translator *i18n.Manager) *MediaHandler {
	return &MediaHandler{
		service:         service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

type mediaPayload struct {
	ID           string  `json:"id"`
	Name         string  `json:"name"`
	OriginalName string  `json:"originalName"`
	Type         string  `json:"type"`
	Size         int64   `json:"size"`
	Url          string  `json:"url"`
	LocalPath    *string `json:"localPath"`
	MimeType     string  `json:"mimeType"`
	ChatId       *ChatId `json:"chatId"`
	MessageId    *string `json:"messageId"`
	Width        *int    `json:"width"`
	Height       *int    `json:"height"`
	Duration     *float64 `json:"duration"`
	Tags         []string `json:"tags"`
	Description  *string `json:"description"`
	UsedCount    int     `json:"usedCount"`
	ThumbnailUrl *string `json:"thumbnailUrl"`
	Checksum     *string `json:"checksum"`
	Version      uint    `json:"version"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// For create operations where all fields are required
type mediaCreatePayload struct {
	ID           string  `json:"id" binding:"required"`
	Name         string  `json:"name" binding:"required"`
	OriginalName string  `json:"originalName" binding:"required"`
	Type         string  `json:"type" binding:"required"`
	Size         int64   `json:"size" binding:"required"`
	Url          string  `json:"url" binding:"required"`
	LocalPath    *string `json:"localPath"`
	MimeType     string  `json:"mimeType" binding:"required"`
	ChatId       *ChatId `json:"chatId"`
	MessageId    *string `json:"messageId"`
	Width        *int    `json:"width"`
	Height       *int    `json:"height"`
	Duration     *float64 `json:"duration"`
	Tags         []string `json:"tags"`
	Description  *string `json:"description"`
	UsedCount    int     `json:"usedCount"`
	ThumbnailUrl *string `json:"thumbnailUrl"`
	Checksum     *string `json:"checksum"`
	Version      uint    `json:"version"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

func (h *MediaHandler) fail(c *gin.Context, err error) {
	switch {
	case errors.Is(err, services.ErrMediaNotFound):
		response.NotFoundError(c, h.t(c, "error.media.notFound"))
	case response.StorageLimitReached(c, err):
	default:
		response.InternalServerError(c, h.t(c, "error.internal"), err)
	}
}

func (h *MediaHandler) ListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	media, err := h.service.ListByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"data": media})
}

func (h *MediaHandler) CreateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload mediaCreatePayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	dto := services.CloudMediaDTO{
		ID:           payload.ID,
		Name:         payload.Name,
		OriginalName: payload.OriginalName,
		Type:         payload.Type,
		Size:         payload.Size,
		Url:          payload.Url,
		LocalPath:    payload.LocalPath,
		MimeType:     payload.MimeType,
		ChatId:       getChatIdFromPayload(payload.ChatId),
		MessageId:    payload.MessageId,
		Width:        payload.Width,
		Height:       payload.Height,
		Duration:     payload.Duration,
		Tags:         payload.Tags,
		Description:  payload.Description,
		UsedCount:    payload.UsedCount,
		ThumbnailUrl: payload.ThumbnailUrl,
		Checksum:     payload.Checksum,
		Version:      payload.Version,
		UpdatedAt:    payload.UpdatedAt,
		IsDeleted:    false,
	}

	if err := h.service.CreateByUser(c.Request.Context(), user, dto); err != nil {
		h.fail(c, err)
		return
	}

	response.Success(c, gin.H{"data": dto})
}

func (h *MediaHandler) UpdateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	id := c.Param("mediaId")
	if id == "" {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	var payload mediaPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	dto := services.CloudMediaDTO{
		ID:           id,
		Name:         payload.Name,
		OriginalName: payload.OriginalName,
		Type:         payload.Type,
		Size:         payload.Size,
		Url:          payload.Url,
		LocalPath:    payload.LocalPath,
		MimeType:     payload.MimeType,
		ChatId:       getChatIdFromPayload(payload.ChatId),
		MessageId:    payload.MessageId,
		Width:        payload.Width,
		Height:       payload.Height,
		Duration:     payload.Duration,
		Tags:         payload.Tags,
		Description:  payload.Description,
		UsedCount:    payload.UsedCount,
		ThumbnailUrl: payload.ThumbnailUrl,
		Checksum:     payload.Checksum,
		Version:      payload.Version,
		UpdatedAt:    payload.UpdatedAt,
		IsDeleted:    false,
	}

	if err := h.service.UpdateByUser(c.Request.Context(), user, dto); err != nil {
		h.fail(c, err)
		return
	}

	response.Success(c, gin.H{"data": dto})
}

const maxDeletedAgoMs = 10 * 365 * 24 * 60 * 60 * 1000

func (h *MediaHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	id := c.Param("mediaId")
	if id == "" {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	// How long ago, so that the clock of the device does not matter.
	var since *time.Time
	if ago := c.Query("deletedAgoMs"); ago != "" {
		ms, err := strconv.ParseInt(ago, 10, 64)
		if err != nil || ms < 0 {
			response.BadRequestError(c, h.t(c, "error.validation"))
			return
		}
		deleted := time.Now().Add(-time.Duration(min(ms, maxDeletedAgoMs)) * time.Millisecond)
		since = &deleted
	}

	if err := h.service.DeleteByUser(c.Request.Context(), user, id, since); err != nil {
		h.fail(c, err)
		return
	}

	response.Success(c, gin.H{"message": "Media deleted successfully"})
}

func (h *MediaHandler) GetByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	id := c.Param("mediaId")
	if id == "" {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	// Get all media and find the specific one
	media, err := h.service.ListByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	for _, item := range media {
		if item.ID == id {
			response.Success(c, gin.H{"data": item})
			return
		}
	}

	response.NotFoundError(c, h.t(c, "error.media.notFound"))
}

func (h *MediaHandler) UpsertByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload mediaPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	dto := services.CloudMediaDTO{
		ID:           payload.ID,
		Name:         payload.Name,
		OriginalName: payload.OriginalName,
		Type:         payload.Type,
		Size:         payload.Size,
		Url:          payload.Url,
		LocalPath:    payload.LocalPath,
		MimeType:     payload.MimeType,
		ChatId:       getChatIdFromPayload(payload.ChatId),
		MessageId:    payload.MessageId,
		Width:        payload.Width,
		Height:       payload.Height,
		Duration:     payload.Duration,
		Tags:         payload.Tags,
		Description:  payload.Description,
		UsedCount:    payload.UsedCount,
		ThumbnailUrl: payload.ThumbnailUrl,
		Checksum:     payload.Checksum,
		Version:      payload.Version,
		UpdatedAt:    payload.UpdatedAt,
		IsDeleted:    false,
	}

	// Try to update first, if not found, create
	err := h.service.UpdateByUser(c.Request.Context(), user, dto)
	if errors.Is(err, services.ErrMediaNotFound) {
		err = h.service.CreateByUser(c.Request.Context(), user, dto)
	}
	if err != nil {
		h.fail(c, err)
		return
	}

	response.Success(c, gin.H{"data": dto})
}

func (h *MediaHandler) GetByChatId(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	chatId := c.Param("chatId")
	if chatId == "" {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	// Get all media and filter by chatId
	media, err := h.service.ListByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	var chatMedia []services.CloudMediaDTO
	for _, item := range media {
		if item.ChatId != nil && *item.ChatId == chatId {
			chatMedia = append(chatMedia, item)
		}
	}

	response.Success(c, gin.H{"data": chatMedia})
}

func (h *MediaHandler) SearchByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	searchTerm := c.Query("search")
	if searchTerm == "" {
		response.BadRequestError(c, h.t(c, "error.validation"))
		return
	}

	// Get all media and filter by search term
	media, err := h.service.ListByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	var searchResults []services.CloudMediaDTO
	for _, item := range media {
		// Simple search in name, original name, and description
		if containsSearchTerm(item.Name, searchTerm) ||
			containsSearchTerm(item.OriginalName, searchTerm) ||
			(item.Description != nil && containsSearchTerm(*item.Description, searchTerm)) {
			searchResults = append(searchResults, item)
		}
	}

	response.Success(c, gin.H{"data": searchResults})
}

// Helper function for search
func containsSearchTerm(text, term string) bool {
	// Simple case-insensitive contains check
	return len(text) > 0 && len(term) > 0 &&
		   (text == term ||
		    len(text) >= len(term) &&
		    (text[:len(term)] == term ||
		     text[len(text)-len(term):] == term))
}
