package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"time"

	"gorm.io/datatypes"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type CampaignMediaItem struct {
	ID      FlexibleID       `json:"id"`
	Type    string           `json:"type"`
	Name    string           `json:"name"`
	Data    string           `json:"data"`
	Caption FlexibleCaption  `json:"caption"`
}

// FlexibleID handles both string and number types for ID field
type FlexibleID string

func (f *FlexibleID) UnmarshalJSON(data []byte) error {
	// Try to unmarshal as string first
	var s string
	if err := json.Unmarshal(data, &s); err == nil {
		*f = FlexibleID(s)
		return nil
	}

	// Try to unmarshal as number
	var num float64
	if err := json.Unmarshal(data, &num); err == nil {
		*f = FlexibleID(strconv.FormatFloat(num, 'f', -1, 64))
		return nil
	}

	return fmt.Errorf("cannot unmarshal %s into FlexibleID", string(data))
}

func (f FlexibleID) String() string {
	return string(f)
}

// FlexibleCaption handles both string and object types for caption field
type FlexibleCaption string

func (f *FlexibleCaption) UnmarshalJSON(data []byte) error {
	// Try to unmarshal as string first
	var s string
	if err := json.Unmarshal(data, &s); err == nil {
		*f = FlexibleCaption(s)
		return nil
	}

	// Try to unmarshal as object (for complex caption structures)
	var obj map[string]interface{}
	if err := json.Unmarshal(data, &obj); err == nil {
		// Convert object to JSON string for storage
		jsonBytes, err := json.Marshal(obj)
		if err != nil {
			return err
		}
		*f = FlexibleCaption(jsonBytes)
		return nil
	}

	return fmt.Errorf("cannot unmarshal %s into FlexibleCaption", string(data))
}

func (f FlexibleCaption) String() string {
	return string(f)
}

// GetCaptionText extracts the actual caption text from complex caption structures
func (f FlexibleCaption) GetCaptionText() string {
	if len(f) == 0 {
		return ""
	}

	// Try to unmarshal as object first
	var obj map[string]interface{}
	if err := json.Unmarshal([]byte(f), &obj); err == nil {
		// Handle complex caption structure
		if value, ok := obj["value"]; ok {
			switch v := value.(type) {
			case []interface{}:
				if len(v) > 0 {
					if firstRow, ok := v[0].([]interface{}); ok && len(firstRow) > 0 {
						if text, ok := firstRow[0].(string); ok {
							return text
						}
					}
				}
			case string:
				return v
			}
		}
	}

	// Return as simple string
	return string(f)
}

// MarshalJSON converts FlexibleCaption to JSON for storage
func (f FlexibleCaption) MarshalJSON() ([]byte, error) {
	if len(f) == 0 {
		return []byte(`""`), nil
	}

	// Check if the stored value is a JSON object
	var obj interface{}
	if err := json.Unmarshal([]byte(f), &obj); err == nil {
		return json.Marshal(obj)
	}

	// Otherwise return as string
	return json.Marshal(string(f))
}

// CampaignContactResult represents the result of sending a campaign message to a contact

type CampaignContactResult struct {
	ContactID  string     `json:"contactId"`
	Status     string     `json:"status"`
	Error      string     `json:"error,omitempty"`
	SentAt     *time.Time `json:"sentAt,omitempty"`
	MediaIndex *int       `json:"mediaIndex,omitempty"`
}

// New map format structure for contact results
type CampaignContactResultMap map[string][]CampaignContactResult

// Helper struct for backward compatibility
type ContactResultsData struct {
	// Array format (old)
	Array []CampaignContactResult `json:"contactResults,omitempty"`
	// Map format (new)
	Map CampaignContactResultMap `json:"contactResultsMap,omitempty"`
}

type CloudCampaignDTO struct {
	ID             string                  `json:"id"`
	Name           string                  `json:"name"`
	MessageID      *string                 `json:"messageId,omitempty"`
	ContactIDs     []string                `json:"contactIds"`
	Status         string                  `json:"status"`
	ScheduledAt    *time.Time              `json:"scheduledAt,omitempty"`
	CompletedAt    *time.Time              `json:"completedAt,omitempty"`
	SuccessCount   int                     `json:"successCount"`
	FailedCount    int                     `json:"failedCount"`
	MessageContent string                  `json:"messageContent,omitempty"`
	MessageMedia   []CampaignMediaItem     `json:"messageMedia,omitempty"`
	MessageDelay   int                     `json:"messageDelay"`
	FailureReason  string                  `json:"failureReason,omitempty"`
	FailedAt       *time.Time              `json:"failedAt,omitempty"`
	PausedAt       *time.Time              `json:"pausedAt,omitempty"`
	ResumedAt      *time.Time              `json:"resumedAt,omitempty"`
	ContactResults []CampaignContactResult `json:"contactResults,omitempty"`        // Legacy array format
	ContactResultsMap CampaignContactResultMap `json:"contactResultsMap,omitempty"` // New map format
	UpdatedAt      time.Time               `json:"updatedAt"`
	Version        uint                    `json:"version"`
	Deleted        bool                    `json:"deleted"`
	Source         string                  `json:"source"`
	CreatedAt      time.Time               `json:"createdAt"`
}

type CloudCampaignUpsert = CloudCampaignDTO

type CloudCampaignService interface {
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudCampaignDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudCampaignUpsert) (map[string]string, error)
	List(ctx context.Context, tenant *models.Tenant) ([]CloudCampaignDTO, error)
	Get(ctx context.Context, tenant *models.Tenant, externalID string) (*CloudCampaignDTO, error)
	Create(ctx context.Context, tenant *models.Tenant, user *models.User, dto CloudCampaignDTO) (*CloudCampaignDTO, error)
	Update(ctx context.Context, tenant *models.Tenant, externalID string, dto CloudCampaignDTO) (*CloudCampaignDTO, error)
	Delete(ctx context.Context, tenant *models.Tenant, externalID string) error
	BulkUpsert(ctx context.Context, tenant *models.Tenant, user *models.User, upserts []CloudCampaignUpsert) (map[string]string, error)
	// User-based methods
	ListByUser(ctx context.Context, user *models.User) ([]CloudCampaignDTO, error)
	GetByUser(ctx context.Context, user *models.User, externalID string) (*CloudCampaignDTO, error)
	CreateByUser(ctx context.Context, user *models.User, dto CloudCampaignDTO) (*CloudCampaignDTO, error)
	UpdateByUser(ctx context.Context, user *models.User, externalID string, dto CloudCampaignDTO) (*CloudCampaignDTO, error)
	DeleteByUser(ctx context.Context, user *models.User, externalID string) error
	PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudCampaignDTO, error)
	PushByUser(ctx context.Context, user *models.User, inputs []CloudCampaignUpsert) (map[string]string, error)
}

type cloudCampaignService struct {
	repo repositories.CloudCampaignRepository
}

func NewCloudCampaignService(repo repositories.CloudCampaignRepository) CloudCampaignService {
	return &cloudCampaignService{repo: repo}
}

func (s *cloudCampaignService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudCampaignDTO, error) {
	records, err := s.repo.ListSince(ctx, tenant.ID, since)
	if err != nil {
		return nil, fmt.Errorf("failed to list campaigns since %v: %w", since, err)
	}

	dtos := make([]CloudCampaignDTO, 0, len(records))
	for i := range records {
		dto := s.modelToDTO(&records[i])
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudCampaignService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudCampaignUpsert) (map[string]string, error) {
	return s.BulkUpsert(ctx, tenant, user, inputs)
}

func (s *cloudCampaignService) List(ctx context.Context, tenant *models.Tenant) ([]CloudCampaignDTO, error) {
	campaigns, err := s.repo.FindByTenantAndUser(ctx, tenant.ID, 0)
	if err != nil {
		return nil, fmt.Errorf("failed to list campaigns: %w", err)
	}

	dtos := make([]CloudCampaignDTO, 0, len(campaigns))
	for _, campaign := range campaigns {
		dto := s.modelToDTO(campaign)
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudCampaignService) Get(ctx context.Context, tenant *models.Tenant, externalID string) (*CloudCampaignDTO, error) {
	campaign, err := s.repo.FindByExternalID(ctx, tenant.ID, externalID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get campaign: %w", err)
	}

	dto := s.modelToDTO(campaign)
	return &dto, nil
}

func (s *cloudCampaignService) Create(ctx context.Context, tenant *models.Tenant, user *models.User, dto CloudCampaignDTO) (*CloudCampaignDTO, error) {
	record, err := s.dtoToModel(dto, tenant.ID, user.ID)
	if err != nil {
		return nil, err
	}

	if err := s.repo.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("failed to create campaign: %w", err)
	}

	created := s.modelToDTO(record)
	return &created, nil
}

func (s *cloudCampaignService) Update(ctx context.Context, tenant *models.Tenant, externalID string, dto CloudCampaignDTO) (*CloudCampaignDTO, error) {
	existing, err := s.repo.FindByExternalID(ctx, tenant.ID, externalID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to find campaign: %w", err)
	}

	updated, err := s.dtoToModel(dto, tenant.ID, existing.UserID)
	if err != nil {
		return nil, err
	}
	updated.ID = existing.ID

	if err := s.repo.Update(ctx, updated); err != nil {
		return nil, fmt.Errorf("failed to update campaign: %w", err)
	}

	dtoOut := s.modelToDTO(updated)
	return &dtoOut, nil
}

func (s *cloudCampaignService) Delete(ctx context.Context, tenant *models.Tenant, externalID string) error {
	existing, err := s.repo.FindByExternalID(ctx, tenant.ID, externalID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		return fmt.Errorf("failed to find campaign: %w", err)
	}

	existing.IsDeleted = true
	existing.DataUpdatedAt = time.Now().UTC()

	if err := s.repo.Update(ctx, existing); err != nil {
		return fmt.Errorf("failed to delete campaign: %w", err)
	}
	return nil
}

func (s *cloudCampaignService) BulkUpsert(ctx context.Context, tenant *models.Tenant, user *models.User, upserts []CloudCampaignUpsert) (map[string]string, error) {
	results := make(map[string]string)

	for _, upsert := range upserts {
		record, err := s.dtoToModel(upsert, tenant.ID, user.ID)
		if err != nil {
			results[upsert.ID] = fmt.Sprintf("invalid payload: %v", err)
			continue
		}
		if record.Source == "" {
			record.Source = "client"
		}

		saved, err := s.repo.Upsert(ctx, record)
		if err != nil {
			results[upsert.ID] = fmt.Sprintf("upsert failed: %v", err)
			continue
		}
		if saved.IsDeleted {
			results[upsert.ID] = "deleted"
		} else {
			results[upsert.ID] = "ok"
		}
	}

	return results, nil
}

func (s *cloudCampaignService) modelToDTO(campaign *models.CloudCampaign) CloudCampaignDTO {
	// Decode contact results using flexible format support
	arrayResults, mapResults := decodeContactResultsFlexible(campaign.ContactResults)

	return CloudCampaignDTO{
		ID:                campaign.CampaignID,
		Name:              campaign.Name,
		MessageID:         campaign.MessageID,
		ContactIDs:        decodeStringSlice(campaign.ContactIDs),
		Status:            campaign.Status,
		ScheduledAt:       campaign.ScheduledAt,
		CompletedAt:       campaign.CompletedAt,
		SuccessCount:      campaign.SuccessCount,
		FailedCount:       campaign.FailedCount,
		MessageContent:    campaign.MessageContent,
		MessageMedia:      decodeMediaItems(campaign.MessageMedia),
		MessageDelay:      defaultMessageDelay(campaign.MessageDelay),
		FailureReason:     campaign.FailureReason,
		FailedAt:          campaign.FailedAt,
		PausedAt:          campaign.PausedAt,
		ResumedAt:         campaign.ResumedAt,
		ContactResults:    arrayResults,    // Legacy array format
		ContactResultsMap: mapResults,     // New map format
		UpdatedAt:         campaign.DataUpdatedAt,
		Version:           campaign.Version,
		Deleted:           campaign.IsDeleted,
		Source:            campaign.Source,
	}
}

// Encode contact results with support for both array and map formats
func encodeContactResults(arrayResults []CampaignContactResult, mapResults CampaignContactResultMap) (datatypes.JSON, error) {
	// Prefer map format if it has data
	if len(mapResults) > 0 {
		return json.Marshal(mapResults)
	}

	// Fallback to array format
	return json.Marshal(arrayResults)
}

func (s *cloudCampaignService) dtoToModel(dto CloudCampaignDTO, tenantID, userID uint) (*models.CloudCampaign, error) {
	contactIDsJSON, err := json.Marshal(dto.ContactIDs)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal contact ids: %w", err)
	}

	mediaJSON, err := json.Marshal(dto.MessageMedia)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal message media: %w", err)
	}

	resultsJSON, err := encodeContactResults(dto.ContactResults, dto.ContactResultsMap)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal contact results: %w", err)
	}

	updatedAt := dto.UpdatedAt
	if updatedAt.IsZero() {
		updatedAt = time.Now().UTC()
	}

	version := dto.Version
	if version == 0 {
		version = 1
	}

	delay := defaultMessageDelay(dto.MessageDelay)

	record := &models.CloudCampaign{
		TenantID:       tenantID,
		UserID:         userID,
		CampaignID:     dto.ID,
		Name:           dto.Name,
		MessageID:      dto.MessageID,
		ContactIDs:     datatypes.JSON(contactIDsJSON),
		Status:         dto.Status,
		ScheduledAt:    dto.ScheduledAt,
		CompletedAt:    dto.CompletedAt,
		SuccessCount:   dto.SuccessCount,
		FailedCount:    dto.FailedCount,
		MessageContent: dto.MessageContent,
		MessageMedia:   datatypes.JSON(mediaJSON),
		MessageDelay:   delay,
		FailureReason:  dto.FailureReason,
		FailedAt:       dto.FailedAt,
		PausedAt:       dto.PausedAt,
		ResumedAt:      dto.ResumedAt,
		ContactResults: datatypes.JSON(resultsJSON),
		Version:        version,
		DataUpdatedAt:  updatedAt,
		Source:         dto.Source,
		IsDeleted:      dto.Deleted,
	}

	return record, nil
}

func decodeStringSlice(data datatypes.JSON) []string {
	if len(data) == 0 {
		return []string{}
	}
	var values []string
	if err := json.Unmarshal(data, &values); err != nil {
		return []string{}
	}
	return values
}

func decodeMediaItems(data datatypes.JSON) []CampaignMediaItem {
	if len(data) == 0 {
		return []CampaignMediaItem{}
	}
	var items []CampaignMediaItem
	if err := json.Unmarshal(data, &items); err != nil {
		return []CampaignMediaItem{}
	}
	return items
}

func decodeContactResults(data datatypes.JSON) []CampaignContactResult {
	if len(data) == 0 {
		return []CampaignContactResult{}
	}
	var results []CampaignContactResult
	if err := json.Unmarshal(data, &results); err != nil {
		return []CampaignContactResult{}
	}
	return results
}

// Decode contact results with support for both array and map formats
func decodeContactResultsFlexible(data datatypes.JSON) ([]CampaignContactResult, CampaignContactResultMap) {
	if len(data) == 0 {
		return []CampaignContactResult{}, CampaignContactResultMap{}
	}

	// First try to decode as map format (new)
	var resultMap CampaignContactResultMap
	if err := json.Unmarshal(data, &resultMap); err == nil && len(resultMap) > 0 {
		// Successfully decoded as map format
		return convertMapToArray(resultMap), resultMap
	}

	// Fallback to array format (old)
	var resultArray []CampaignContactResult
	if err := json.Unmarshal(data, &resultArray); err != nil {
		return []CampaignContactResult{}, CampaignContactResultMap{}
	}

	return resultArray, convertArrayToMap(resultArray)
}

// Convert map format to array format (flatten all results)
func convertMapToArray(mapFormat CampaignContactResultMap) []CampaignContactResult {
	var resultArray []CampaignContactResult
	for contactID, results := range mapFormat {
		for _, result := range results {
			result.ContactID = contactID // Ensure ContactID is set
			resultArray = append(resultArray, result)
		}
	}
	return resultArray
}

// Convert array format to map format
func convertArrayToMap(arrayFormat []CampaignContactResult) CampaignContactResultMap {
	mapFormat := make(CampaignContactResultMap)
	for _, result := range arrayFormat {
		if result.ContactID == "" {
			continue
		}
		if mapFormat[result.ContactID] == nil {
			mapFormat[result.ContactID] = []CampaignContactResult{}
		}
		mapFormat[result.ContactID] = append(mapFormat[result.ContactID], result)
	}
	return mapFormat
}

func defaultMessageDelay(value int) int {
	if value <= 0 {
		return 2000
	}
	return value
}

// User-based methods implementation

func (s *cloudCampaignService) ListByUser(ctx context.Context, user *models.User) ([]CloudCampaignDTO, error) {
	campaigns, err := s.repo.FindByUserID(ctx, user.ID)
	if err != nil {
		return nil, fmt.Errorf("failed to list campaigns by user: %w", err)
	}

	dtos := make([]CloudCampaignDTO, 0, len(campaigns))
	for _, campaign := range campaigns {
		dto := s.modelToDTO(campaign)
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudCampaignService) GetByUser(ctx context.Context, user *models.User, externalID string) (*CloudCampaignDTO, error) {
	campaign, err := s.repo.FindByUserIDAndExternalID(ctx, user.ID, externalID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get campaign by user: %w", err)
	}

	dto := s.modelToDTO(campaign)
	return &dto, nil
}

func (s *cloudCampaignService) CreateByUser(ctx context.Context, user *models.User, dto CloudCampaignDTO) (*CloudCampaignDTO, error) {
	record, err := s.dtoToModel(dto, user.TenantID, user.ID)
	if err != nil {
		return nil, err
	}

	if err := s.repo.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("failed to create campaign by user: %w", err)
	}

	created := s.modelToDTO(record)
	return &created, nil
}

func (s *cloudCampaignService) UpdateByUser(ctx context.Context, user *models.User, externalID string, dto CloudCampaignDTO) (*CloudCampaignDTO, error) {
	existing, err := s.repo.FindByUserIDAndExternalID(ctx, user.ID, externalID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to find campaign by user: %w", err)
	}

	updated, err := s.dtoToModel(dto, user.TenantID, user.ID)
	if err != nil {
		return nil, err
	}
	updated.ID = existing.ID

	if err := s.repo.Update(ctx, updated); err != nil {
		return nil, fmt.Errorf("failed to update campaign by user: %w", err)
	}

	dtoOut := s.modelToDTO(updated)
	return &dtoOut, nil
}

func (s *cloudCampaignService) DeleteByUser(ctx context.Context, user *models.User, externalID string) error {
	existing, err := s.repo.FindByUserIDAndExternalID(ctx, user.ID, externalID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		return fmt.Errorf("failed to find campaign by user: %w", err)
	}

	existing.IsDeleted = true
	existing.DataUpdatedAt = time.Now().UTC()

	if err := s.repo.Update(ctx, existing); err != nil {
		return fmt.Errorf("failed to delete campaign by user: %w", err)
	}
	return nil
}

func (s *cloudCampaignService) PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudCampaignDTO, error) {
	records, err := s.repo.ListSinceByUserID(ctx, user.ID, since)
	if err != nil {
		return nil, fmt.Errorf("failed to pull campaigns by user since %v: %w", since, err)
	}

	dtos := make([]CloudCampaignDTO, 0, len(records))
	for i := range records {
		dto := s.modelToDTO(&records[i])
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudCampaignService) PushByUser(ctx context.Context, user *models.User, inputs []CloudCampaignUpsert) (map[string]string, error) {
	results := make(map[string]string)

	for _, upsert := range inputs {
		record, err := s.dtoToModel(upsert, user.TenantID, user.ID)
		if err != nil {
			results[upsert.ID] = fmt.Sprintf("invalid payload: %v", err)
			continue
		}
		if record.Source == "" {
			record.Source = "client"
		}

		saved, err := s.repo.Upsert(ctx, record)
		if err != nil {
			results[upsert.ID] = fmt.Sprintf("upsert failed: %v", err)
			continue
		}
		if saved.IsDeleted {
			results[upsert.ID] = "deleted"
		} else {
			results[upsert.ID] = "ok"
		}
	}

	return results, nil
}
