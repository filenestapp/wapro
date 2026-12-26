package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"time"
	"unicode/utf8"

	"gorm.io/datatypes"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type CampaignMediaItem struct {
	ID      FlexibleID      `json:"id"`
	Type    string          `json:"type"`
	Name    string          `json:"name"`
	Data    string          `json:"data"`
	Caption FlexibleCaption `json:"caption"`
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
	ResultIndex *int       `json:"resultIndex,omitempty"` // Original position in a partial report.
	ContactID   string     `json:"contactId"`
	Status      string     `json:"status"`
	Error       string     `json:"error,omitempty"`
	SentAt      *time.Time `json:"sentAt,omitempty"`
	MediaIndex  *int       `json:"mediaIndex,omitempty"`

	MessageID    string `json:"messageId,omitempty"`
	AckStatus    string `json:"ackStatus,omitempty"`
	AckTimestamp *int64 `json:"ackTimestamp,omitempty"`
	// Of a row of a CSV campaign. An empty object of placeholders is not the same as none.
	Placeholders   json.RawMessage `json:"placeholders,omitempty"`
	CsvMessageType string          `json:"csvMessageType,omitempty"`
	MessageContent *string         `json:"messageContent,omitempty"`
	Content        *string         `json:"content,omitempty"`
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
	ID                string                   `json:"id"`
	Name              string                   `json:"name"`
	MessageID         *string                  `json:"messageId,omitempty"`
	ContactIDs        []string                 `json:"contactIds"`
	Status            string                   `json:"status"`
	ScheduledAt       *time.Time               `json:"scheduledAt,omitempty"`
	CompletedAt       *time.Time               `json:"completedAt,omitempty"`
	SuccessCount      int                      `json:"successCount"`
	FailedCount       int                      `json:"failedCount"`
	MessageContent    string                   `json:"messageContent,omitempty"`
	MessageMedia      []CampaignMediaItem      `json:"messageMedia,omitempty"`
	MessageDelay      int                      `json:"messageDelay"`
	FailureReason     string                   `json:"failureReason,omitempty"`
	FailedAt          *time.Time               `json:"failedAt,omitempty"`
	PausedAt          *time.Time               `json:"pausedAt,omitempty"`
	ResumedAt         *time.Time               `json:"resumedAt,omitempty"`
	ContactResults    []CampaignContactResult  `json:"contactResults,omitempty"`    // Legacy array format
	ContactResultsMap CampaignContactResultMap `json:"contactResultsMap,omitempty"` // New map format
	UpdatedAt         time.Time                `json:"updatedAt"`
	Version           uint                     `json:"version"`
	Deleted           bool                     `json:"deleted"`
	Source            string                   `json:"source"`
	CreatedAt         time.Time                `json:"createdAt"`

	// Campaign device fields (§4.6). Missing versions are zero.
	WhatsAppNumber      string     `json:"whatsappNumber,omitempty"`
	AssignedDeviceID    string     `json:"assignedDeviceId,omitempty"`
	AssignedDeviceLabel string     `json:"assignedDeviceLabel,omitempty"`
	ControlVersion      uint       `json:"controlVersion,omitempty"`
	ProgressVersion     uint       `json:"progressVersion,omitempty"`
	CancelRequestedAt   *time.Time `json:"cancelRequestedAt,omitempty"`
	ForceCancelled      bool       `json:"forceCancelled,omitempty"`

	// StoredResults are the results as the database has them. If they are set, they are stored instead of
	// ContactResults and ContactResultsMap, which cannot tell in which of the two forms they came.
	StoredResults datatypes.JSON `json:"-"`
}

type CloudCampaignUpsert = CloudCampaignDTO

// ErrCampaignIDUsed reports a new campaign with an ID that the database already has.
var ErrCampaignIDUsed = errors.New("campaign ID is already used")

type CloudCampaignService interface {
	// User-based methods
	ListByUser(ctx context.Context, user *models.User) ([]CloudCampaignDTO, error)
	GetByUser(ctx context.Context, user *models.User, externalID string) (*CloudCampaignDTO, error)
	CreateByUser(ctx context.Context, user *models.User, dto CloudCampaignDTO) (*CloudCampaignDTO, error)
	UpdateByUser(ctx context.Context, user *models.User, externalID string, dto CloudCampaignDTO) (*CloudCampaignDTO, error)
	DeleteByUser(ctx context.Context, user *models.User, externalID string, device CampaignDevice, unstartedOnly bool) error
	PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudCampaignDTO, error)
	PushByUser(ctx context.Context, user *models.User, inputs []CloudCampaignUpsert) (map[string]string, error)

	// For clients that know which device sends a campaign (campaign_devices.go)
	ListForDevice(ctx context.Context, user *models.User, status string) ([]CloudCampaignDTO, time.Time, error)
	GetForDevice(ctx context.Context, user *models.User, id string) (*CloudCampaignDTO, error)
	CreateForDevice(ctx context.Context, user *models.User, dto CloudCampaignDTO, device CampaignDevice, number string, report CampaignRunReport) (*CampaignState, error)
	Claim(ctx context.Context, user *models.User, id string, device CampaignDevice, token string, version uint) (*CampaignState, error)
	Resume(ctx context.Context, user *models.User, id string, device CampaignDevice, token string, adopt bool, version uint) (*CampaignState, error)
	Progress(ctx context.Context, user *models.User, id string, device CampaignDevice, report CampaignRunReport) (*CampaignState, error)
	Release(ctx context.Context, user *models.User, id string, device CampaignDevice, release CampaignRelease) (*CampaignState, error)
	Reschedule(ctx context.Context, user *models.User, id string, device CampaignDevice, version uint, at time.Time, adopt bool) (*CampaignState, error)
	Transfer(ctx context.Context, user *models.User, id string, device CampaignDevice, version uint) (*CampaignState, error)
	Cancel(ctx context.Context, user *models.User, id string, device CampaignDevice, version uint, adopt bool) (*CampaignState, error)
	RequestCancel(ctx context.Context, user *models.User, id string, force bool, version uint) (*CampaignState, error)
}

type cloudCampaignService struct {
	repo repositories.CloudCampaignRepository
	now  func() time.Time
}

func NewCloudCampaignService(repo repositories.CloudCampaignRepository) CloudCampaignService {
	return &cloudCampaignService{repo: repo, now: time.Now}
}

func (s *cloudCampaignService) modelToDTO(campaign *models.CloudCampaign) CloudCampaignDTO {
	// Decode contact results using flexible format support
	arrayResults, mapResults := decodeContactResultsFlexible(campaign.ContactResults)

	dto := CloudCampaignDTO{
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
		ContactResults:    arrayResults, // Legacy array format
		ContactResultsMap: mapResults,   // New map format
		UpdatedAt:         campaign.DataUpdatedAt,
		Version:           campaign.Version,
		Deleted:           campaign.IsDeleted,
		Source:            campaign.Source,
		CreatedAt:         campaign.CreatedAt,
		StoredResults:     campaign.ContactResults,
	}
	dto.WhatsAppNumber = campaign.WhatsAppNumber
	if campaign.AssignedDeviceID != "" {
		dto.AssignedDeviceID = campaign.AssignedDeviceID
		dto.AssignedDeviceLabel = campaign.AssignedDeviceLabel
		dto.ControlVersion = campaign.ControlVersion
		dto.ProgressVersion = campaign.ProgressVersion
		dto.CancelRequestedAt = campaign.CancelRequestedAt
		dto.ForceCancelled = campaign.ForceCancelled
	}
	return dto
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

func (s *cloudCampaignService) dtoToModel(dto CloudCampaignDTO, user *models.User) (*models.CloudCampaign, error) {
	if utf8.RuneCountInString(dto.Name) > 255 {
		return nil, campaignInput("name has at most 255 characters")
	}
	if err := checkCampaignDates(dto.ScheduledAt, dto.CompletedAt, dto.FailedAt, dto.PausedAt, dto.ResumedAt); err != nil {
		return nil, err
	}
	for _, date := range []time.Time{dto.CreatedAt, dto.UpdatedAt} {
		if !date.IsZero() {
			if err := checkCampaignDates(&date); err != nil {
				return nil, err
			}
		}
	}
	contactIDsJSON, err := json.Marshal(dto.ContactIDs)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal contact ids: %w", err)
	}

	mediaJSON, err := json.Marshal(dto.MessageMedia)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal message media: %w", err)
	}

	resultsJSON := dto.StoredResults
	if resultsJSON == nil {
		if resultsJSON, err = encodeContactResults(dto.ContactResults, dto.ContactResultsMap); err != nil {
			return nil, fmt.Errorf("failed to marshal contact results: %w", err)
		}
	}

	if len(resultsJSON) > maxCampaignResultsBytes {
		return nil, ErrCampaignResults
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
		BaseModel:      models.BaseModel{CreatedAt: dto.CreatedAt},
		TenantID:       user.TenantID,
		UserID:         user.ID,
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
		ContactResults: resultsJSON,
		Version:        version,
		DataUpdatedAt:  updatedAt,
		Source:         dto.Source,
		IsDeleted:      dto.Deleted,
	}
	if repositories.HasWhatsAppNumber(user) {
		record.WhatsAppNumber = user.ExternalID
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
	for _, contactID := range slices.Sorted(maps.Keys(mapFormat)) {
		for _, result := range mapFormat[contactID] {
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
	campaigns, err := s.repo.FindByUserID(ctx, user.TenantID, user.ID)
	if err != nil {
		return nil, fmt.Errorf("failed to list campaigns by user: %w", err)
	}

	dtos := make([]CloudCampaignDTO, 0, len(campaigns))
	for _, campaign := range campaigns {
		if !legacyNumber(campaign, user) {
			continue
		}
		dto := s.modelToDTO(campaign)
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudCampaignService) GetByUser(ctx context.Context, user *models.User, externalID string) (*CloudCampaignDTO, error) {
	campaign, err := s.repo.FindByUserIDAndExternalID(ctx, user.TenantID, user.ID, externalID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to get campaign by user: %w", err)
	}

	if !legacyNumber(campaign, user) {
		return nil, nil
	}
	dto := s.modelToDTO(campaign)
	return &dto, nil
}

func (s *cloudCampaignService) CreateByUser(ctx context.Context, user *models.User, dto CloudCampaignDTO) (*CloudCampaignDTO, error) {
	if !repositories.HasWhatsAppNumber(user) {
		return nil, notAssignedDevice()
	}
	record, err := s.dtoToModel(dto, user)
	if err != nil {
		return nil, err
	}

	existing, err := s.repo.FindByExternalID(ctx, user.TenantID, user.ID, record.CampaignID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, fmt.Errorf("failed to find campaign by user: %w", err)
	}
	if existing != nil && !legacyNumber(existing, user) {
		return nil, ErrCampaignIDUsed
	}
	if existing != nil && existing.IsDeleted {
		deleted := s.modelToDTO(existing)
		return &deleted, nil
	}

	if err := s.repo.Create(ctx, record); err != nil {
		if repositories.IsDuplicateKey(err) {
			return nil, ErrCampaignIDUsed
		}
		return nil, fmt.Errorf("failed to create campaign by user: %w", err)
	}

	created := s.modelToDTO(record)
	return &created, nil
}

func (s *cloudCampaignService) UpdateByUser(ctx context.Context, user *models.User, externalID string, dto CloudCampaignDTO) (*CloudCampaignDTO, error) {
	if !repositories.HasWhatsAppNumber(user) {
		return nil, notAssignedDevice()
	}
	existing, err := s.repo.FindByUserIDAndExternalID(ctx, user.TenantID, user.ID, externalID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to find campaign by user: %w", err)
	}

	if !legacyNumber(existing, user) {
		return nil, nil
	}
	if existing.AssignedDeviceID != "" {
		refusal := campaignChanged()
		refusal.State = s.state(existing, "")
		return nil, refusal
	}
	updated, err := s.dtoToModel(dto, user)
	if err != nil {
		return nil, err
	}
	updated.ID = existing.ID
	updated.CreatedAt = existing.CreatedAt

	if err := s.repo.Update(ctx, updated); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			// Deleted meanwhile, or it has a device, which changes it by other requests.
			latest, err := s.repo.FindByUserIDAndExternalID(ctx, user.TenantID, user.ID, externalID)
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, nil
			}
			if err != nil {
				return nil, fmt.Errorf("failed to find campaign by user: %w", err)
			}
			if !legacyNumber(latest, user) {
				return nil, nil
			}
			refusal := campaignChanged()
			refusal.State = s.state(latest, "")
			return nil, refusal
		}
		return nil, fmt.Errorf("failed to update campaign by user: %w", err)
	}

	dtoOut := s.modelToDTO(updated)
	return &dtoOut, nil
}

func (s *cloudCampaignService) PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudCampaignDTO, error) {
	records, err := s.repo.ListSinceByUserID(ctx, user.TenantID, user.ID, since)
	if err != nil {
		return nil, fmt.Errorf("failed to pull campaigns by user since %v: %w", since, err)
	}

	dtos := make([]CloudCampaignDTO, 0, len(records))
	for i := range records {
		if !legacyNumber(&records[i], user) {
			continue
		}
		dto := s.modelToDTO(&records[i])
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudCampaignService) PushByUser(ctx context.Context, user *models.User, inputs []CloudCampaignUpsert) (map[string]string, error) {
	if !repositories.HasWhatsAppNumber(user) {
		return nil, notAssignedDevice()
	}
	results := make(map[string]string)

	for _, upsert := range inputs {
		record, err := s.dtoToModel(upsert, user)
		if err != nil {
			results[upsert.ID] = fmt.Sprintf("invalid payload: %v", err)
			continue
		}
		if record.Source == "" {
			record.Source = "client"
		}

		saved, err := s.repo.Upsert(ctx, record)
		if repositories.IsDuplicateKey(err) {
			results[upsert.ID] = "conflict"
			continue
		}
		if err != nil {
			results[upsert.ID] = fmt.Sprintf("upsert failed: %v", err)
			continue
		}
		switch {
		case !legacyNumber(saved, user):
			results[upsert.ID] = "conflict"
		case saved.IsDeleted:
			results[upsert.ID] = "deleted"
		case saved.AssignedDeviceID != "":
			results[upsert.ID] = "unchanged"
		default:
			results[upsert.ID] = "ok"
		}
	}

	return results, nil
}
