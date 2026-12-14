package extension

import (
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// ContactSyncHandler coordinates contact sync between client and cloud.
type ContactSyncHandler struct {
	contacts   services.CloudContactService
	translator *i18n.Manager
	AbstractHandler
}

func NewContactSyncHandler(service services.CloudContactService, translator *i18n.Manager) *ContactSyncHandler {
	return &ContactSyncHandler{contacts: service, translator: translator}
}

type contactSyncPullQuery struct {
	Since string `form:"since"`
}

type contactSyncPushPayload struct {
	Contacts []struct {
		ID        string         `json:"id" binding:"required"`
		Payload   map[string]any `json:"payload"`
		UpdatedAt string         `json:"updatedAt" binding:"required"`
		Version   uint           `json:"version"`
		Deleted   bool           `json:"deleted"`
	} `json:"contacts" binding:"required,dive"`
}

func (h *ContactSyncHandler) Pull(c *gin.Context) {
	tenant, user := h.mustContext(c)
	if tenant == nil || user == nil {
		return
	}

	var query contactSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.contacts.Pull(c.Request.Context(), tenant, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"contacts": items})
}

func (h *ContactSyncHandler) Push(c *gin.Context) {
	tenant, user := h.mustContext(c)
	if tenant == nil || user == nil {
		return
	}

	var payload contactSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudContactUpsert, 0, len(payload.Contacts))
	for _, item := range payload.Contacts {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		// 从payload中提取ContactInfo和CustomData
		contactInfo, _ := item.Payload["contactInfo"].(map[string]any)
		customData, _ := item.Payload["customData"].(map[string]any)
		if contactInfo == nil {
			contactInfo = make(map[string]any)
		}
		if customData == nil {
			customData = make(map[string]any)
		}

		upserts = append(upserts, services.CloudContactUpsert{
			ID:          item.ID,
			ContactInfo: contactInfo,
			CustomData:  customData,
			IsActive:    !item.Deleted,
			UpdatedAt:   updatedAt,
			Version:     item.Version,
			Deleted:     item.Deleted,
		})
	}

	result, err := h.contacts.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}

// User-based methods (optimized for extension use)

func (h *ContactSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query contactSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.sync.invalid_since"))
		return
	}

	items, err := h.contacts.PullByUser(c.Request.Context(), user, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"contacts": items})
}

func (h *ContactSyncHandler) PushByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var payload contactSyncPushPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	upserts := make([]services.CloudContactUpsert, 0, len(payload.Contacts))
	for _, item := range payload.Contacts {
		updatedAt, err := time.Parse(time.RFC3339Nano, item.UpdatedAt)
		if err != nil {
			response.BadRequestError(c, h.t(c, "error.sync.invalid_timestamp"))
			return
		}
		// Extract ContactInfo and CustomData from payload
		contactInfo, _ := item.Payload["contactInfo"].(map[string]any)
		customData, _ := item.Payload["customData"].(map[string]any)
		if contactInfo == nil {
			contactInfo = make(map[string]any)
		}
		if customData == nil {
			customData = make(map[string]any)
		}

		upserts = append(upserts, services.CloudContactUpsert{
			ID:          item.ID,
			ContactInfo: contactInfo,
			CustomData:  customData,
			IsActive:    !item.Deleted,
			UpdatedAt:   updatedAt,
			Version:     item.Version,
			Deleted:     item.Deleted,
		})
	}

	result, err := h.contacts.PushByUser(c.Request.Context(), user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, result)
}
