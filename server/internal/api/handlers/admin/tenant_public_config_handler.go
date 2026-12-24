package admin

import (
	"encoding/json"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/datatypes"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/integrations"
)

type TenantPublicConfigHandler struct {
	db           *gorm.DB
	integrations *integrations.Service
	translator   *i18n.Manager
}

func NewTenantPublicConfigHandler(db *gorm.DB, service *integrations.Service, translator *i18n.Manager) *TenantPublicConfigHandler {
	return &TenantPublicConfigHandler{db: db, integrations: service, translator: translator}
}

type tenantPublicConfigRequest struct {
	Enabled           bool            `json:"enabled"`
	AllowedContactIDs []string        `json:"allowedContactIds"`
	AllowedIPs        []string        `json:"allowedIps"`
	MessageTemplates  json.RawMessage `json:"messageTemplates"`
	KnowledgeBase     json.RawMessage `json:"knowledgeBase"`
	Tasks             json.RawMessage `json:"tasks"`
	Flows             json.RawMessage `json:"flows"`
	Plugins           json.RawMessage `json:"plugins"`
}

type tenantPublicConfigResponse struct {
	ID                uint            `json:"id"`
	TenantID          uint            `json:"tenantId"`
	Enabled           bool            `json:"enabled"`
	AllowedContactIDs []string        `json:"allowedContactIds"`
	AllowedIPs        []string        `json:"allowedIps"`
	MessageTemplates  json.RawMessage `json:"messageTemplates"`
	KnowledgeBase     json.RawMessage `json:"knowledgeBase"`
	Tasks             json.RawMessage `json:"tasks"`
	Flows             json.RawMessage `json:"flows"`
	Plugins           json.RawMessage `json:"plugins"`
	UpdatedAt         time.Time       `json:"updatedAt"`
}

func (h *TenantPublicConfigHandler) Get(c *gin.Context) {
	tenantID, ok := h.parseTenantID(c)
	if !ok {
		return
	}

	var config models.TenantPublicConfig
	err := h.db.WithContext(c.Request.Context()).Where("tenant_id = ?", tenantID).First(&config).Error
	if err != nil {
		if err == gorm.ErrRecordNotFound {
			response.Success(c, h.defaultResponse(tenantID))
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, h.toResponse(&config))
}

func (h *TenantPublicConfigHandler) Update(c *gin.Context) {
	tenantID, ok := h.parseTenantID(c)
	if !ok {
		return
	}

	var req tenantPublicConfigRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, "Invalid request body")
		return
	}

	if !h.isJSONArray(req.MessageTemplates) ||
		!h.isJSONArray(req.KnowledgeBase) ||
		!h.isJSONArray(req.Tasks) ||
		!h.isJSONArray(req.Flows) ||
		!h.isJSONArray(req.Plugins) {
		response.BadRequestError(c, "messageTemplates, knowledgeBase, tasks, flows and plugins must be JSON arrays")
		return
	}

	if tenantID != 0 {
		var tenant models.Tenant
		if err := h.db.WithContext(c.Request.Context()).First(&tenant, tenantID).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				response.NotFoundError(c, "Tenant not found")
				return
			}
			response.InternalServerError(c, h.t(c, "error.internal"), err)
			return
		}
	}

	if err := h.integrations.CheckShared(c.Request.Context(), tenantID, req.Flows, req.Plugins); err != nil {
		adminIntegrationFailure(c, err)
		return
	}

	var config models.TenantPublicConfig
	err := h.db.WithContext(c.Request.Context()).Where("tenant_id = ?", tenantID).First(&config).Error
	if err != nil && err != gorm.ErrRecordNotFound {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	config.TenantID = tenantID
	config.Enabled = req.Enabled
	config.AllowedContactIDs = mustNullableJSON(req.AllowedContactIDs)
	config.AllowedIPs = mustJSON(req.AllowedIPs)
	config.MessageTemplates = normalizeNullableArrayJSON(req.MessageTemplates)
	config.KnowledgeBase = normalizeArrayJSON(req.KnowledgeBase)
	config.Tasks = normalizeNullableArrayJSON(req.Tasks)
	config.Flows = normalizeNullableArrayJSON(req.Flows)
	config.Plugins = normalizeNullableArrayJSON(req.Plugins)

	if err := h.db.WithContext(c.Request.Context()).Save(&config).Error; err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, h.toResponse(&config))
}

func (h *TenantPublicConfigHandler) parseTenantID(c *gin.Context) (uint, bool) {
	raw := strings.TrimSpace(c.Param("tenantId"))
	if raw == "0" {
		scope, ok := middleware.GetAdminScope(c)
		if ok && scope.IsSuperAdmin {
			return 0, true
		}
		response.Error(c, 403, 403, "Tenant access denied")
		return 0, false
	}

	tenantID, err := strconv.ParseUint(raw, 10, 64)
	if err != nil || tenantID == 0 {
		response.BadRequestError(c, "invalid tenant id")
		return 0, false
	}
	return requireScopedTenantID(c, raw)
}

func (h *TenantPublicConfigHandler) toResponse(config *models.TenantPublicConfig) tenantPublicConfigResponse {
	return tenantPublicConfigResponse{
		ID:                config.ID,
		TenantID:          config.TenantID,
		Enabled:           config.Enabled,
		AllowedContactIDs: decodeStringArray(config.AllowedContactIDs),
		AllowedIPs:        decodeStringArray(config.AllowedIPs),
		MessageTemplates:  rawOrEmptyArray(config.MessageTemplates),
		KnowledgeBase:     rawOrEmptyArray(config.KnowledgeBase),
		Tasks:             rawOrEmptyArray(config.Tasks),
		Flows:             rawOrEmptyArray(config.Flows),
		Plugins:           rawOrEmptyArray(config.Plugins),
		UpdatedAt:         config.UpdatedAt,
	}
}

func (h *TenantPublicConfigHandler) defaultResponse(tenantID uint) tenantPublicConfigResponse {
	return tenantPublicConfigResponse{
		TenantID:          tenantID,
		Enabled:           false,
		AllowedContactIDs: []string{},
		AllowedIPs:        []string{},
		MessageTemplates:  json.RawMessage("[]"),
		KnowledgeBase:     json.RawMessage("[]"),
		Tasks:             json.RawMessage("[]"),
		Flows:             json.RawMessage("[]"),
		Plugins:           json.RawMessage("[]"),
	}
}

func (h *TenantPublicConfigHandler) isJSONArray(raw json.RawMessage) bool {
	var arr []any
	return json.Unmarshal(normalizeArrayJSON(raw), &arr) == nil
}

func (h *TenantPublicConfigHandler) t(c *gin.Context, key string) string {
	locale := c.GetString(string(middleware.LocaleContextKey))
	return h.translator.T(locale, key, nil)
}

func normalizeArrayJSON(raw json.RawMessage) datatypes.JSON {
	if len(raw) == 0 {
		return datatypes.JSON("[]")
	}
	return datatypes.JSON(raw)
}

func normalizeNullableArrayJSON(raw json.RawMessage) datatypes.JSON {
	if len(raw) == 0 || isJSONNull(raw) {
		return nil
	}
	return datatypes.JSON(raw)
}

func rawOrEmptyArray(data datatypes.JSON) json.RawMessage {
	if len(data) == 0 {
		return json.RawMessage("[]")
	}
	return json.RawMessage(data)
}

func mustJSON(value any) datatypes.JSON {
	data, err := json.Marshal(value)
	if err != nil {
		return datatypes.JSON("[]")
	}
	return datatypes.JSON(data)
}

func mustNullableJSON(value any) datatypes.JSON {
	data, err := json.Marshal(value)
	if err != nil || isJSONNull(data) {
		return nil
	}
	return datatypes.JSON(data)
}

func isJSONNull(data []byte) bool {
	return strings.EqualFold(strings.TrimSpace(string(data)), "null")
}

func decodeStringArray(data datatypes.JSON) []string {
	if len(data) == 0 {
		return []string{}
	}
	var values []string
	if err := json.Unmarshal(data, &values); err != nil {
		return []string{}
	}
	return values
}
