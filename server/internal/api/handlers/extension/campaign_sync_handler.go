package extension

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type CampaignSyncHandler struct {
	campaigns  services.CloudCampaignService
	translator *i18n.Manager
	AbstractHandler
}

func NewCampaignSyncHandler(service services.CloudCampaignService, translator *i18n.Manager) *CampaignSyncHandler {
	return &CampaignSyncHandler{
		campaigns:       service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

type campaignSyncPullQuery struct {
	Since string `form:"since"`
}

type campaignSyncPushPayload struct {
	Campaigns []campaignSyncItem `json:"campaigns"`
}

type campaignSyncItem struct {
	ID             string                           `json:"id"`
	Name           string                           `json:"name"`
	MessageID      string                           `json:"messageId"`
	ContactIDs     []string                         `json:"contactIds"`
	Status         string                           `json:"status"`
	ScheduledAt    string                           `json:"scheduledAt"`
	CompletedAt    string                           `json:"completedAt"`
	SuccessCount   int                              `json:"successCount"`
	FailedCount    int                              `json:"failedCount"`
	MessageContent string                           `json:"messageContent"`
	MessageMedia   []services.CampaignMediaItem     `json:"messageMedia"`
	MessageDelay   int                              `json:"messageDelay"`
	FailureReason  string                           `json:"failureReason"`
	FailedAt       string                           `json:"failedAt"`
	PausedAt           string                                      `json:"pausedAt"`
	ResumedAt          string                                      `json:"resumedAt"`
	ContactResults     interface{}                                 `json:"contactResults"`           // Can be array or map (frontend compatibility)
	ContactResultsMap  map[string][]services.CampaignContactResult   `json:"contactResultsMap"`        // New map format
	CreatedAt          string                                      `json:"createdAt"`
	UpdatedAt      string                           `json:"updatedAt"`
	Version        uint                             `json:"version"`
	Deleted        bool                             `json:"deleted"`
	Source         string                           `json:"source"`
}

func (h *CampaignSyncHandler) Pull(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var query campaignSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, "Invalid 'since' parameter format")
		return
	}

	campaigns, err := h.campaigns.List(c.Request.Context(), tenant)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	// Filter campaigns by 'since' time if provided
	var filteredCampaigns []services.CloudCampaignDTO
	for _, campaign := range campaigns {
		if since.IsZero() || campaign.UpdatedAt.After(since) {
			filteredCampaigns = append(filteredCampaigns, campaign)
		}
	}

	response.Success(c, gin.H{"campaigns": filteredCampaigns})
}

func (h *CampaignSyncHandler) Push(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	body, err := io.ReadAll(c.Request.Body)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}
	defer c.Request.Body.Close()

	body = bytes.TrimSpace(body)
	if len(body) == 0 {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	var upserts []services.CloudCampaignUpsert

	var payload campaignSyncPushPayload
	if err := json.Unmarshal(body, &payload); err == nil && len(payload.Campaigns) > 0 {
		for _, item := range payload.Campaigns {
			upsert, buildErr := buildCampaignUpsertFromSync(item)
			if buildErr != nil {
				response.BadRequestError(c, buildErr.Error())
				return
			}
			upserts = append(upserts, upsert)
		}
	} else {
		var single campaignSyncItem
		if err := json.Unmarshal(body, &single); err != nil {
			response.BadRequestError(c, h.t(c, "error.validation.failed"))
			return
		}
		upsert, buildErr := buildCampaignUpsertFromSync(single)
		if buildErr != nil {
			response.BadRequestError(c, buildErr.Error())
			return
		}
		upserts = append(upserts, upsert)
	}

	user := h.mustUser(c)
	if user == nil {
		return
	}

	results, err := h.campaigns.Push(c.Request.Context(), tenant, user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, results)
}

func buildCampaignUpsertFromSync(item campaignSyncItem) (services.CloudCampaignUpsert, error) {
	dto := services.CloudCampaignDTO{
		ID:             strings.TrimSpace(item.ID),
		Name:           strings.TrimSpace(item.Name),
		ContactIDs:     append([]string(nil), item.ContactIDs...),
		Status:            strings.TrimSpace(item.Status),
		MessageContent:    item.MessageContent,
		MessageMedia:      append([]services.CampaignMediaItem(nil), item.MessageMedia...),
		ContactResultsMap: item.ContactResultsMap,
		MessageDelay:      item.MessageDelay,
		SuccessCount:      item.SuccessCount,
		FailedCount:       item.FailedCount,
		FailureReason:     item.FailureReason,
		Deleted:           item.Deleted,
		Source:            strings.TrimSpace(item.Source),
	}

	// Handle ContactResults - can be array or map (frontend compatibility)
	if item.ContactResults != nil {
		switch v := item.ContactResults.(type) {
		case []interface{}:
			// Array format
			var arrayResults []services.CampaignContactResult
			for _, item := range v {
				if resultData, err := json.Marshal(item); err == nil {
					var result services.CampaignContactResult
					if err := json.Unmarshal(resultData, &result); err == nil {
						arrayResults = append(arrayResults, result)
					}
				}
			}
			dto.ContactResults = arrayResults
		case map[string]interface{}:
			// Map format - frontend incorrectly put map data in contactResults field
			var mapResults map[string][]services.CampaignContactResult
			if mapData, err := json.Marshal(v); err == nil {
				if err := json.Unmarshal(mapData, &mapResults); err == nil {
					dto.ContactResultsMap = mapResults
				}
			}
		default:
			// Try to marshal as array first
			if arrayData, err := json.Marshal(item.ContactResults); err == nil {
				var arrayResults []services.CampaignContactResult
				if err := json.Unmarshal(arrayData, &arrayResults); err == nil {
					dto.ContactResults = arrayResults
				}
			}
		}
	}

	// If we have ContactResultsMap but no ContactResults, convert to array for backward compatibility
	if len(dto.ContactResults) == 0 && len(dto.ContactResultsMap) > 0 {
		dto.ContactResults = convertMapToArrayForSync(dto.ContactResultsMap)
	}

	if dto.ContactIDs == nil {
		dto.ContactIDs = []string{}
	}
	if dto.MessageMedia == nil {
		dto.MessageMedia = []services.CampaignMediaItem{}
	}
	if dto.ContactResults == nil {
		dto.ContactResults = []services.CampaignContactResult{}
	}
	if dto.ContactResultsMap == nil {
		dto.ContactResultsMap = make(map[string][]services.CampaignContactResult)
	}

	if dto.ID == "" {
		return services.CloudCampaignUpsert{}, fmt.Errorf("missing campaign id")
	}
	if dto.Name == "" {
		return services.CloudCampaignUpsert{}, fmt.Errorf("missing campaign name")
	}

	// Validate ContactResultsMap if provided
	if item.ContactResultsMap != nil {
		for contactID, results := range item.ContactResultsMap {
			if !strings.Contains(contactID, "@") {
				return services.CloudCampaignUpsert{}, fmt.Errorf("invalid contact ID format: %s", contactID)
			}
			for i, result := range results {
				if result.ContactID != "" && result.ContactID != contactID {
					return services.CloudCampaignUpsert{}, fmt.Errorf("contact ID mismatch: map key %s vs result %s", contactID, result.ContactID)
				}
				// Ensure ContactID in result matches the map key
				if results[i].ContactID == "" {
					results[i].ContactID = contactID
				}
			}
		}
	}

	if dto.Status == "" {
		dto.Status = "draft"
	}

	if item.MessageID != "" {
		trimmed := strings.TrimSpace(item.MessageID)
		if trimmed != "" {
			dto.MessageID = &trimmed
		} else {
			dto.MessageID = nil
		}
	}

	if ts, err := parseCampaignTimePtr(item.ScheduledAt); err != nil {
		return services.CloudCampaignUpsert{}, fmt.Errorf("invalid scheduledAt: %w", err)
	} else {
		dto.ScheduledAt = ts
	}

	if ts, err := parseCampaignTimePtr(item.CompletedAt); err != nil {
		return services.CloudCampaignUpsert{}, fmt.Errorf("invalid completedAt: %w", err)
	} else {
		dto.CompletedAt = ts
	}

	if ts, err := parseCampaignTimePtr(item.PausedAt); err != nil {
		return services.CloudCampaignUpsert{}, fmt.Errorf("invalid pausedAt: %w", err)
	} else {
		dto.PausedAt = ts
	}

	if ts, err := parseCampaignTimePtr(item.ResumedAt); err != nil {
		return services.CloudCampaignUpsert{}, fmt.Errorf("invalid resumedAt: %w", err)
	} else {
		dto.ResumedAt = ts
	}

	if ts, err := parseCampaignTimePtr(item.FailedAt); err != nil {
		return services.CloudCampaignUpsert{}, fmt.Errorf("invalid failedAt: %w", err)
	} else {
		dto.FailedAt = ts
	}

	if item.SuccessCount != 0 {
		dto.SuccessCount = item.SuccessCount
	}
	if item.FailedCount != 0 {
		dto.FailedCount = item.FailedCount
	}
	if item.FailureReason != "" {
		dto.FailureReason = strings.TrimSpace(item.FailureReason)
	}

	if item.MessageDelay != 0 {
		dto.MessageDelay = normalizeCampaignDelaySync(item.MessageDelay)
	}

	updatedAt := strings.TrimSpace(item.UpdatedAt)
	if updatedAt == "" {
		dto.UpdatedAt = time.Now().UTC()
	} else {
		ts, err := parseCampaignTimeString(updatedAt)
		if err != nil {
			return services.CloudCampaignUpsert{}, fmt.Errorf("invalid updatedAt: %w", err)
		}
		dto.UpdatedAt = ts
	}

	createdAt := strings.TrimSpace(item.CreatedAt)
	if createdAt == "" {
		dto.CreatedAt = time.Now().UTC()
	} else {
		ts, err := parseCampaignTimeString(createdAt)
		if err != nil {
			return services.CloudCampaignUpsert{}, fmt.Errorf("invalid createdAt: %w", err)
		}
		dto.CreatedAt = ts
	}

	if item.Version > 0 {
		dto.Version = item.Version
	} else {
		dto.Version = 1
	}

	if dto.Source == "" {
		dto.Source = "client"
	}

	return services.CloudCampaignUpsert(dto), nil
}

func parseCampaignTimePtr(value string) (*time.Time, error) {
	if value == "" {
		return nil, nil
	}
	ts, err := parseCampaignTimeString(value)
	if err != nil {
		return nil, err
	}
	return &ts, nil
}

func parseCampaignTimeString(value string) (time.Time, error) {
	layouts := []string{time.RFC3339Nano, time.RFC3339}
	for _, layout := range layouts {
		if ts, err := time.Parse(layout, value); err == nil {
			return ts.UTC(), nil
		}
	}
	return time.Time{}, fmt.Errorf("invalid time format: %s", value)
}

func normalizeCampaignDelaySync(value int) int {
	if value <= 0 {
		return 2000
	}
	return value
}

// User-based methods (optimized for extension use)

func (h *CampaignSyncHandler) PullByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var query campaignSyncPullQuery
	if err := c.ShouldBindQuery(&query); err != nil {
		response.BadRequestError(c, err.Error())
		return
	}

	since, err := parseTimeSinceParam(query.Since)
	if err != nil {
		response.BadRequestError(c, "Invalid 'since' parameter format")
		return
	}

	campaigns, err := h.campaigns.PullByUser(c.Request.Context(), user, since)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"campaigns": campaigns})
}

func (h *CampaignSyncHandler) PushByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	body, err := io.ReadAll(c.Request.Body)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}
	defer c.Request.Body.Close()

	body = bytes.TrimSpace(body)
	if len(body) == 0 {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	var upserts []services.CloudCampaignUpsert

	var payload campaignSyncPushPayload
	if err := json.Unmarshal(body, &payload); err == nil && len(payload.Campaigns) > 0 {
		for _, item := range payload.Campaigns {
			upsert, buildErr := buildCampaignUpsertFromSync(item)
			if buildErr != nil {
				response.BadRequestError(c, fmt.Sprintf("Campaign %s: %s", item.ID, buildErr.Error()))
				return
			}
			upserts = append(upserts, upsert)
		}
	} else {
		var single campaignSyncItem
		if err := json.Unmarshal(body, &single); err != nil {
			response.BadRequestError(c, fmt.Sprintf("JSON parsing failed: %s", err.Error()))
			return
		}
		upsert, buildErr := buildCampaignUpsertFromSync(single)
		if buildErr != nil {
			response.BadRequestError(c, fmt.Sprintf("Campaign %s: %s", single.ID, buildErr.Error()))
			return
		}
		upserts = append(upserts, upsert)
	}

	results, err := h.campaigns.PushByUser(c.Request.Context(), user, upserts)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, results)
}

func convertArrayToMapForSync(inputArray []services.CampaignContactResult) map[string][]services.CampaignContactResult {
	resultMap := make(map[string][]services.CampaignContactResult)
	for _, result := range inputArray {
		if result.ContactID != "" {
			if resultMap[result.ContactID] == nil {
				resultMap[result.ContactID] = []services.CampaignContactResult{}
			}
			resultMap[result.ContactID] = append(resultMap[result.ContactID], result)
		}
	}
	return resultMap
}

func convertMapToArrayForSync(inputMap map[string][]services.CampaignContactResult) []services.CampaignContactResult {
	var resultArray []services.CampaignContactResult
	for contactID, results := range inputMap {
		for _, result := range results {
			result.ContactID = contactID
			resultArray = append(resultArray, result)
		}
	}
	return resultArray
}
