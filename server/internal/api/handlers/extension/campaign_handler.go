package extension

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/api/response"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type CampaignHandler struct {
	campaigns  services.CloudCampaignService
	translator *i18n.Manager
	AbstractHandler
}

func NewCampaignHandler(service services.CloudCampaignService, translator *i18n.Manager) *CampaignHandler {
	return &CampaignHandler{
		campaigns:       service,
		translator:      translator,
		AbstractHandler: *NewAbstractHandler(translator),
	}
}

type campaignRequest struct {
	ID                string                                      `json:"id"`
	Name              string                                      `json:"name"`
	MessageID         *string                                     `json:"messageId"`
	ContactIDs        []string                                    `json:"contactIds"`
	Status            string                                      `json:"status"`
	ScheduledAt       *string                                     `json:"scheduledAt"`
	CompletedAt       *string                                     `json:"completedAt"`
	SuccessCount      *int                                        `json:"successCount"`
	FailedCount       *int                                        `json:"failedCount"`
	MessageContent    string                                      `json:"messageContent"`
	MessageMedia      []services.CampaignMediaItem                `json:"messageMedia"`
	MessageDelay      *int                                        `json:"messageDelay"`
	ContactResults    interface{}                                 `json:"contactResults"`    // Can be array or map (frontend compatibility)
	ContactResultsMap map[string][]services.CampaignContactResult `json:"contactResultsMap"` // New map format
	PausedAt          *string                                     `json:"pausedAt"`
	ResumedAt         *string                                     `json:"resumedAt"`
	FailureReason     *string                                     `json:"failureReason"`
	FailedAt          *string                                     `json:"failedAt"`
	CreatedAt         time.Time                                   `json:"createdAt"`
	UpdatedAt         time.Time                                   `json:"updatedAt"`
	Version           uint                                        `json:"version"`
	Deleted           bool                                        `json:"deleted"`
}

func (h *CampaignHandler) List(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	campaigns, err := h.campaigns.List(c.Request.Context(), tenant)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"campaigns": campaigns})
}

func (h *CampaignHandler) Get(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	campaignID := strings.TrimSpace(c.Param("campaignId"))
	if campaignID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	campaign, err := h.campaigns.Get(c.Request.Context(), tenant, campaignID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if campaign == nil {
		response.NotFoundError(c, h.t(c, "error.notFound"))
		return
	}

	response.Success(c, campaign)
}

func (h *CampaignHandler) Create(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	var req campaignRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	if strings.TrimSpace(req.ID) == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	dto, err := h.requestToDTO(req, nil)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	dto.ID = strings.TrimSpace(req.ID)
	dto.Version = 1
	dto.UpdatedAt = time.Now().UTC()
	dto.Deleted = false
	dto.Source = "api"

	user := h.mustUser(c)
	if user == nil {
		return
	}

	created, err := h.campaigns.Create(c.Request.Context(), tenant, user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *CampaignHandler) Update(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	campaignID := strings.TrimSpace(c.Param("campaignId"))
	if campaignID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req campaignRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	// Get current version for increment
	existing, err := h.campaigns.Get(c.Request.Context(), tenant, campaignID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if existing == nil {
		response.NotFoundError(c, h.t(c, "error.notFound"))
		return
	}

	dto, err := h.requestToDTO(req, existing)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	dto.ID = campaignID
	if req.Version > 0 {
		dto.Version = req.Version
	} else {
		dto.Version = existing.Version + 1
	}
	dto.UpdatedAt = time.Now().UTC()
	dto.Deleted = false
	dto.Source = "api"

	updated, err := h.campaigns.Update(c.Request.Context(), tenant, campaignID, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if updated == nil {
		response.NotFoundError(c, h.t(c, "error.notFound"))
		return
	}

	response.Success(c, updated)
}

func (h *CampaignHandler) Delete(c *gin.Context) {
	tenant := h.mustTenant(c)
	if tenant == nil {
		return
	}

	campaignID := strings.TrimSpace(c.Param("campaignId"))
	if campaignID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	if err := h.campaigns.Delete(c.Request.Context(), tenant, campaignID); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}

func (h *CampaignHandler) requestToDTO(req campaignRequest, existing *services.CloudCampaignDTO) (services.CloudCampaignDTO, error) {
	dto := services.CloudCampaignDTO{
		ContactIDs:        []string{},
		MessageMedia:      []services.CampaignMediaItem{},
		ContactResults:    []services.CampaignContactResult{},
		ContactResultsMap: make(map[string][]services.CampaignContactResult),
		MessageDelay:      2000,
	}

	if existing != nil {
		dto = *existing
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
		if dto.MessageDelay == 0 {
			dto.MessageDelay = 2000
		}
	}

	name := strings.TrimSpace(req.Name)
	if name != "" {
		dto.Name = name
	} else if existing == nil {
		return dto, fmt.Errorf("name is required")
	}

	if req.ContactIDs != nil {
		dto.ContactIDs = append([]string(nil), req.ContactIDs...)
	} else if existing == nil && dto.ContactIDs == nil {
		dto.ContactIDs = []string{}
	}

	status := strings.TrimSpace(req.Status)
	if status != "" {
		dto.Status = status
	} else if existing == nil && dto.Status == "" {
		dto.Status = "draft"
	}

	if req.MessageID != nil {
		trimmed := strings.TrimSpace(*req.MessageID)
		if trimmed != "" {
			dto.MessageID = &trimmed
		} else {
			dto.MessageID = nil
		}
	} else if existing == nil {
		dto.MessageID = nil
	}

	if ts, err := parseISOTime(req.ScheduledAt); err != nil {
		return dto, fmt.Errorf("invalid scheduledAt: %w", err)
	} else if req.ScheduledAt != nil {
		dto.ScheduledAt = ts
	} else if existing == nil {
		dto.ScheduledAt = nil
	}

	if ts, err := parseISOTime(req.CompletedAt); err != nil {
		return dto, fmt.Errorf("invalid completedAt: %w", err)
	} else if req.CompletedAt != nil {
		dto.CompletedAt = ts
	} else if existing == nil {
		dto.CompletedAt = nil
	}

	if req.SuccessCount != nil {
		dto.SuccessCount = *req.SuccessCount
	} else if existing == nil {
		dto.SuccessCount = 0
	}

	if req.FailedCount != nil {
		dto.FailedCount = *req.FailedCount
	} else if existing == nil {
		dto.FailedCount = 0
	}

	dto.MessageContent = req.MessageContent

	if req.MessageMedia != nil {
		dto.MessageMedia = append([]services.CampaignMediaItem(nil), req.MessageMedia...)
	} else if existing == nil && dto.MessageMedia == nil {
		dto.MessageMedia = []services.CampaignMediaItem{}
	}

	if req.MessageDelay != nil {
		dto.MessageDelay = normalizeCampaignDelay(*req.MessageDelay)
	} else if existing == nil && dto.MessageDelay == 0 {
		dto.MessageDelay = 2000
	}

	// Handle contact results - support both array and map formats
	if req.ContactResultsMap != nil && len(req.ContactResultsMap) > 0 {
		// Use map format (new)
		dto.ContactResultsMap = make(map[string][]services.CampaignContactResult)
		for contactID, results := range req.ContactResultsMap {
			// Enhanced validation for contact ID format
			if !strings.Contains(contactID, "@") || len(contactID) < 3 {
				return dto, fmt.Errorf("invalid contact ID format: %s (must contain @ and be at least 3 chars)", contactID)
			}
			// Check for malformed contact IDs that might indicate JSON parsing issues
			if strings.Contains(contactID, ":") || strings.Contains(contactID, "{") || strings.Contains(contactID, "}") {
				return dto, fmt.Errorf("malformed contact ID detected (likely JSON parsing issue): %s", contactID)
			}
			if len(results) > 0 {
				dto.ContactResultsMap[contactID] = append([]services.CampaignContactResult(nil), results...)
			}
		}
		// Convert map to array for backward compatibility
		dto.ContactResults = convertMapToArrayForHandler(req.ContactResultsMap)
	} else if req.ContactResults != nil {
		// Handle ContactResults - can be array or map (frontend compatibility)
		switch v := req.ContactResults.(type) {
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
			dto.ContactResultsMap = convertArrayToMapForHandler(arrayResults)
		case map[string]interface{}:
			// Map format - frontend incorrectly put map data in contactResults field
			var mapResults map[string][]services.CampaignContactResult
			if mapData, err := json.Marshal(v); err == nil {
				if err := json.Unmarshal(mapData, &mapResults); err == nil {
					// Validate contact IDs in the map
					for contactID := range mapResults {
						if !strings.Contains(contactID, "@") || len(contactID) < 3 {
							return dto, fmt.Errorf("invalid contact ID format in contactResults: %s (must contain @ and be at least 3 chars)", contactID)
						}
						// Check for malformed contact IDs that might indicate JSON parsing issues
						if strings.Contains(contactID, ":") || strings.Contains(contactID, "{") || strings.Contains(contactID, "}") {
							return dto, fmt.Errorf("malformed contact ID detected in contactResults (likely JSON parsing issue): %s", contactID)
						}
					}
					dto.ContactResultsMap = mapResults
					dto.ContactResults = convertMapToArrayForHandler(mapResults)
				}
			}
		default:
			// Try to handle as array of CampaignContactResult (legacy behavior)
			// This requires special handling since we can't directly cast interface{} to []CampaignContactResult
			if results, ok := req.ContactResults.([]services.CampaignContactResult); ok {
				dto.ContactResults = results
				dto.ContactResultsMap = convertArrayToMapForHandler(results)
			}
		}
	} else if existing == nil {
		// Initialize empty collections for new campaign
		dto.ContactResults = []services.CampaignContactResult{}
		dto.ContactResultsMap = make(map[string][]services.CampaignContactResult)
	}

	if ts, err := parseISOTime(req.PausedAt); err != nil {
		return dto, fmt.Errorf("invalid pausedAt: %w", err)
	} else if req.PausedAt != nil {
		dto.PausedAt = ts
	} else if existing == nil {
		dto.PausedAt = nil
	}

	if ts, err := parseISOTime(req.ResumedAt); err != nil {
		return dto, fmt.Errorf("invalid resumedAt: %w", err)
	} else if req.ResumedAt != nil {
		dto.ResumedAt = ts
	} else if existing == nil {
		dto.ResumedAt = nil
	}

	if ts, err := parseISOTime(req.FailedAt); err != nil {
		return dto, fmt.Errorf("invalid failedAt: %w", err)
	} else if req.FailedAt != nil {
		dto.FailedAt = ts
	} else if existing == nil {
		dto.FailedAt = nil
	}

	if req.FailureReason != nil {
		dto.FailureReason = strings.TrimSpace(*req.FailureReason)
	} else if existing == nil {
		dto.FailureReason = ""
	}

	return dto, nil
}

// Helper functions for format conversion in handler
func convertMapToArrayForHandler(inputMap map[string][]services.CampaignContactResult) []services.CampaignContactResult {
	var resultArray []services.CampaignContactResult
	for contactID, results := range inputMap {
		for _, result := range results {
			result.ContactID = contactID
			resultArray = append(resultArray, result)
		}
	}
	return resultArray
}

func convertArrayToMapForHandler(inputArray []services.CampaignContactResult) map[string][]services.CampaignContactResult {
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

func parseISOTime(value *string) (*time.Time, error) {
	if value == nil {
		return nil, nil
	}
	trimmed := strings.TrimSpace(*value)
	if trimmed == "" {
		return nil, nil
	}
	layouts := []string{time.RFC3339Nano, time.RFC3339}
	for _, layout := range layouts {
		if ts, err := time.Parse(layout, trimmed); err == nil {
			utc := ts.UTC()
			return &utc, nil
		}
	}
	return nil, fmt.Errorf("invalid time format: %s", trimmed)
}

func normalizeCampaignDelay(value int) int {
	if value <= 0 {
		return 2000
	}
	return value
}

// User-based methods (optimized for extension use)

func (h *CampaignHandler) ListByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	campaigns, err := h.campaigns.ListByUser(c.Request.Context(), user)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, gin.H{"campaigns": campaigns})
}

func (h *CampaignHandler) GetByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	campaignID := strings.TrimSpace(c.Param("campaignId"))
	if campaignID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	campaign, err := h.campaigns.GetByUser(c.Request.Context(), user, campaignID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if campaign == nil {
		response.NotFoundError(c, h.t(c, "error.notFound"))
		return
	}

	response.Success(c, campaign)
}

func (h *CampaignHandler) CreateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	var req campaignRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, fmt.Sprintf("JSON binding failed: %s", err.Error()))
		return
	}

	dto, err := h.requestToDTO(req, nil)
	if err != nil {
		response.BadRequestError(c, fmt.Sprintf("Validation failed: %s", err.Error()))
		return
	}

	// Generate ID if not provided
	if strings.TrimSpace(req.ID) == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}
	dto.ID = strings.TrimSpace(req.ID)
	dto.Version = 1
	dto.UpdatedAt = time.Now().UTC()
	dto.Deleted = false
	dto.Source = "api"

	created, err := h.campaigns.CreateByUser(c.Request.Context(), user, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Success(c, created)
}

func (h *CampaignHandler) UpdateByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	campaignID := strings.TrimSpace(c.Param("campaignId"))
	if campaignID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	var req campaignRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	// Get current version for increment
	existing, err := h.campaigns.GetByUser(c.Request.Context(), user, campaignID)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if existing == nil {
		response.NotFoundError(c, h.t(c, "error.notFound"))
		return
	}

	dto, err := h.requestToDTO(req, existing)
	if err != nil {
		response.BadRequestError(c, h.t(c, "error.validation.failed"))
		return
	}

	dto.ID = campaignID
	if req.Version > 0 {
		dto.Version = req.Version
	} else {
		dto.Version = existing.Version + 1
	}
	dto.UpdatedAt = time.Now().UTC()
	dto.Deleted = false
	dto.Source = "api"

	updated, err := h.campaigns.UpdateByUser(c.Request.Context(), user, campaignID, dto)
	if err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	if updated == nil {
		response.NotFoundError(c, h.t(c, "error.notFound"))
		return
	}

	response.Success(c, updated)
}

func (h *CampaignHandler) DeleteByUser(c *gin.Context) {
	user := h.mustUser(c)
	if user == nil {
		return
	}

	campaignID := strings.TrimSpace(c.Param("campaignId"))
	if campaignID == "" {
		response.BadRequestError(c, h.t(c, "error.validation.required"))
		return
	}

	if err := h.campaigns.DeleteByUser(c.Request.Context(), user, campaignID); err != nil {
		response.InternalServerError(c, h.t(c, "error.internal"), err)
		return
	}

	response.Ok(c)
}
