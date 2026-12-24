package extension

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/datatypes"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type PublicConfigSyncHandler struct {
	db      *gorm.DB
	billing services.BillingService
	AbstractHandler
}

func NewPublicConfigSyncHandler(db *gorm.DB, billing services.BillingService, translator *i18n.Manager) *PublicConfigSyncHandler {
	return &PublicConfigSyncHandler{
		db:              db,
		billing:         billing,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

type publicConfigSyncResponse struct {
	Enabled          bool            `json:"enabled"`
	MessageTemplates json.RawMessage `json:"messageTemplates"`
	KnowledgeBase    json.RawMessage `json:"knowledgeBase"`
	Tasks            json.RawMessage `json:"tasks"`
	Flows            json.RawMessage `json:"flows"`
	Plugins          json.RawMessage `json:"plugins"`
	UpdatedAt        *time.Time      `json:"updatedAt,omitempty"`
}

func (h *PublicConfigSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	tenantIDs, err := h.sharedConfigTenantIDs(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	var config models.TenantPublicConfig
	err = h.db.WithContext(c.Request.Context()).
		Where("tenant_id IN ? AND enabled = ?", tenantIDs, true).
		Order("CASE WHEN tenant_id = 0 THEN 1 ELSE 0 END ASC").
		First(&config).Error
	if err != nil {
		if err == gorm.ErrRecordNotFound {
			response.Success(c, h.emptyResponse())
			return
		}
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if !matchesUserRestriction(config.AllowedContactIDs, user) || !matchesIPRestriction(config.AllowedIPs, c.ClientIP()) {
		response.Success(c, h.emptyResponse())
		return
	}

	updatedAt := config.UpdatedAt
	response.Success(c, publicConfigSyncResponse{
		Enabled:          true,
		MessageTemplates: rawOrEmptyArray(config.MessageTemplates),
		KnowledgeBase:    rawOrEmptyArray(config.KnowledgeBase),
		Tasks:            rawOrEmptyArray(config.Tasks),
		Flows:            rawOrEmptyArray(config.Flows),
		Plugins:          rawOrEmptyArray(config.Plugins),
		UpdatedAt:        &updatedAt,
	})
}

// sharedConfigTenantIDs leaves out the workspace's own shared content while its plan does not
// include team_portal, also for a seat over the limit (contract §4.2 and §5). The global settings
// are for everyone.
func (h *PublicConfigSyncHandler) sharedConfigTenantIDs(ctx context.Context, user *models.User) ([]uint, error) {
	if h.billing != nil && user.TenantID != 0 {
		err := h.billing.CheckUserFeature(ctx, user, "team_portal")
		if errors.Is(err, services.ErrUpgradeRequired) {
			return tenantPublicConfigLookupTenantIDs(0), nil
		}
		if err != nil {
			return nil, err
		}
	}
	return tenantPublicConfigLookupTenantIDs(user.TenantID), nil
}

func tenantPublicConfigLookupTenantIDs(tenantID uint) []uint {
	if tenantID == 0 {
		return []uint{0}
	}
	return []uint{tenantID, 0}
}

func (h *PublicConfigSyncHandler) emptyResponse() publicConfigSyncResponse {
	return publicConfigSyncResponse{
		Enabled:          false,
		MessageTemplates: json.RawMessage("[]"),
		KnowledgeBase:    json.RawMessage("[]"),
		Tasks:            json.RawMessage("[]"),
		Flows:            json.RawMessage("[]"),
		Plugins:          json.RawMessage("[]"),
	}
}

func matchesUserRestriction(raw datatypes.JSON, user *models.User) bool {
	allowed := decodeStringArray(raw)
	if len(allowed) == 0 {
		return true
	}

	candidates := map[string]bool{}
	addCandidate := func(value string) {
		normalized := normalizeIdentifier(value)
		if normalized == "" {
			return
		}
		candidates[normalized] = true
		candidates[strings.TrimSuffix(normalized, "@c.us")] = true
		candidates[strings.TrimSuffix(normalized, "@lid")] = true
	}

	addCandidate(user.ExternalID)
	addCandidate(user.Phone)
	addCandidate(user.Email)

	for _, value := range allowed {
		if candidates[normalizeIdentifier(value)] {
			return true
		}
	}
	return false
}

func matchesIPRestriction(raw datatypes.JSON, clientIP string) bool {
	allowed := decodeStringArray(raw)
	if len(allowed) == 0 {
		return true
	}

	ip := net.ParseIP(strings.TrimSpace(clientIP))
	if ip == nil {
		return false
	}

	for _, entry := range allowed {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}

		if strings.Contains(entry, "/") {
			_, network, err := net.ParseCIDR(entry)
			if err == nil && network.Contains(ip) {
				return true
			}
			continue
		}

		if allowedIP := net.ParseIP(entry); allowedIP != nil && allowedIP.Equal(ip) {
			return true
		}
	}
	return false
}

func normalizeIdentifier(value string) string {
	return strings.ToLower(strings.TrimSpace(value))
}

func rawOrEmptyArray(data datatypes.JSON) json.RawMessage {
	if len(data) == 0 {
		return json.RawMessage("[]")
	}
	return json.RawMessage(data)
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
