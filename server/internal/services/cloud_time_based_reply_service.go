package services

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"gorm.io/datatypes"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type CloudTimeBasedReplyDTO struct {
	ID        string         `json:"id"`
	Payload   map[string]any `json:"payload"`
	UpdatedAt time.Time      `json:"updatedAt"`
	Version   uint           `json:"version"`
	Deleted   bool           `json:"deleted"`
	Source    string         `json:"source"`
}

type CloudTimeBasedReplyUpsert struct {
	ID        string         `json:"id"`
	Payload   map[string]any `json:"payload"`
	UpdatedAt time.Time      `json:"updatedAt"`
	Version   uint           `json:"version"`
	Deleted   bool           `json:"deleted"`
}

type CloudTimeBasedReplySyncResult struct {
	Synced    []CloudTimeBasedReplyDTO `json:"synced"`
	Conflicts []CloudTimeBasedReplyDTO `json:"conflicts"`
}

type TimeBasedReplyEntryInput struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	StartTime  string `json:"startTime"`
	EndTime    string `json:"endTime"`
	Message    string `json:"message"`
	DaysOfWeek []int  `json:"daysOfWeek"`
	Enabled    bool   `json:"enabled"`
	Version    uint   `json:"version"`
}

type TimeBasedReplyEntryDTO struct {
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	StartTime  string    `json:"startTime"`
	EndTime    string    `json:"endTime"`
	Message    string    `json:"message"`
	DaysOfWeek []int     `json:"daysOfWeek"`
	Enabled    bool      `json:"enabled"`
	UpdatedAt  time.Time `json:"updatedAt"`
	Version    uint      `json:"version"`
	Source     string    `json:"source"`
	Deleted    bool      `json:"deleted"`
}

var (
	ErrTimeBasedReplyInvalidInput = errors.New("error.timeBasedReply.invalidInput")
	ErrTimeBasedReplyMissingID    = errors.New("error.timeBasedReply.missingId")
)

type CloudTimeBasedReplyService interface {
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudTimeBasedReplyDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudTimeBasedReplyUpsert) (CloudTimeBasedReplySyncResult, error)
	ListEntries(ctx context.Context, tenant *models.Tenant) ([]TimeBasedReplyEntryDTO, error)
	UpsertEntry(ctx context.Context, tenant *models.Tenant, user *models.User, input TimeBasedReplyEntryInput) (TimeBasedReplyEntryDTO, error)
	DeleteEntry(ctx context.Context, tenant *models.Tenant, user *models.User, replyID string) error
	// User-based methods
	ListEntriesByUser(ctx context.Context, user *models.User) ([]TimeBasedReplyEntryDTO, error)
	UpsertEntryByUser(ctx context.Context, user *models.User, input TimeBasedReplyEntryInput) (TimeBasedReplyEntryDTO, error)
	DeleteEntryByUser(ctx context.Context, user *models.User, replyID string) error
	PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudTimeBasedReplyDTO, error)
	PushByUser(ctx context.Context, user *models.User, inputs []CloudTimeBasedReplyUpsert) (CloudTimeBasedReplySyncResult, error)
}

type cloudTimeBasedReplyService struct {
	replies repositories.CloudTimeBasedReplyRepository
}

func NewCloudTimeBasedReplyService(repo repositories.CloudTimeBasedReplyRepository) CloudTimeBasedReplyService {
	return &cloudTimeBasedReplyService{replies: repo}
}

func (s *cloudTimeBasedReplyService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudTimeBasedReplyDTO, error) {
	records, err := s.replies.ListSince(ctx, tenant.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudTimeBasedReplyDTO, 0, len(records))
	for i := range records {
		dtos = append(dtos, makeTimeBasedReplyDTO(&records[i]))
	}
	return dtos, nil
}

func (s *cloudTimeBasedReplyService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudTimeBasedReplyUpsert) (CloudTimeBasedReplySyncResult, error) {
	result := CloudTimeBasedReplySyncResult{}

	for _, input := range inputs {
		if err := validateTimeBasedReplyInput(input.Payload); err != nil {
			return result, err
		}

		entryID := input.ID
		if entryID == "" {
			return result, ErrTimeBasedReplyMissingID
		}

		existing, err := s.replies.FindByReplyID(ctx, tenant.ID, entryID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		record := buildTimeBasedReplyRecord(input, tenant.ID, user.ID)

		if existing == nil {
			if err := s.replies.Create(ctx, record); err != nil {
				return result, err
			}
			result.Synced = append(result.Synced, makeTimeBasedReplyDTO(record))
		} else {
			if input.Version > existing.Version {
				record.ID = existing.ID
				if err := s.replies.Update(ctx, record); err != nil {
					return result, err
				}
				result.Synced = append(result.Synced, makeTimeBasedReplyDTO(record))
			} else if input.Version < existing.Version {
				result.Conflicts = append(result.Conflicts, makeTimeBasedReplyDTO(existing))
			} else {
				if !input.UpdatedAt.After(existing.DataUpdatedAt) {
					result.Conflicts = append(result.Conflicts, makeTimeBasedReplyDTO(existing))
				} else {
					record.ID = existing.ID
					if err := s.replies.Update(ctx, record); err != nil {
						return result, err
					}
					result.Synced = append(result.Synced, makeTimeBasedReplyDTO(record))
				}
			}
		}
	}

	return result, nil
}

func (s *cloudTimeBasedReplyService) ListEntries(ctx context.Context, tenant *models.Tenant) ([]TimeBasedReplyEntryDTO, error) {
	records, err := s.replies.ListSince(ctx, tenant.ID, time.Time{})
	if err != nil {
		return nil, err
	}

	dtos := make([]TimeBasedReplyEntryDTO, 0, len(records))
	for i := range records {
		dto, err := recordToEntryDTO(&records[i])
		if err != nil {
			continue
		}
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudTimeBasedReplyService) UpsertEntry(ctx context.Context, tenant *models.Tenant, user *models.User, input TimeBasedReplyEntryInput) (TimeBasedReplyEntryDTO, error) {
	if strings.TrimSpace(input.ID) == "" {
		return TimeBasedReplyEntryDTO{}, ErrTimeBasedReplyMissingID
	}

	payload := map[string]any{
		"id":         input.ID,
		"name":       input.Name,
		"startTime":  input.StartTime,
		"endTime":    input.EndTime,
		"message":    input.Message,
		"daysOfWeek": input.DaysOfWeek,
		"enabled":    input.Enabled,
	}

	if err := validateTimeBasedReplyInput(payload); err != nil {
		return TimeBasedReplyEntryDTO{}, err
	}

	existing, err := s.replies.FindByReplyID(ctx, tenant.ID, input.ID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return TimeBasedReplyEntryDTO{}, err
	}

	now := time.Now().UTC()
	daysJSON, _ := json.Marshal(input.DaysOfWeek)

	if existing == nil {
		record := &models.CloudTimeBasedReply{
			TenantID:      tenant.ID,
			UserID:        user.ID,
			ReplyID:       input.ID,
			Name:          input.Name,
			StartTime:     input.StartTime,
			EndTime:       input.EndTime,
			Message:       input.Message,
			DaysOfWeek:    datatypes.JSON(daysJSON),
			Enabled:       input.Enabled,
			Version:       1,
			DataUpdatedAt: now,
			Source:        "api",
			IsDeleted:     false,
		}
		if err := s.replies.Create(ctx, record); err != nil {
			return TimeBasedReplyEntryDTO{}, err
		}
		return recordToEntryDTO(record)
	}

	existing.Name = input.Name
	existing.StartTime = input.StartTime
	existing.EndTime = input.EndTime
	existing.Message = input.Message
	existing.DaysOfWeek = datatypes.JSON(daysJSON)
	existing.Enabled = input.Enabled
	existing.Version++
	existing.DataUpdatedAt = now
	existing.Source = "api"
	existing.IsDeleted = false

	if err := s.replies.Update(ctx, existing); err != nil {
		return TimeBasedReplyEntryDTO{}, err
	}

	return recordToEntryDTO(existing)
}

func (s *cloudTimeBasedReplyService) DeleteEntry(ctx context.Context, tenant *models.Tenant, user *models.User, replyID string) error {
	existing, err := s.replies.FindByReplyID(ctx, tenant.ID, replyID)
	if err != nil {
		return err
	}

	existing.IsDeleted = true
	existing.Version++
	existing.DataUpdatedAt = time.Now().UTC()
	existing.Source = "api"

	return s.replies.Update(ctx, existing)
}

// User-based methods implementation

func (s *cloudTimeBasedReplyService) PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudTimeBasedReplyDTO, error) {
	records, err := s.replies.ListSinceByUserID(ctx, user.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudTimeBasedReplyDTO, 0, len(records))
	for i := range records {
		dtos = append(dtos, makeTimeBasedReplyDTO(&records[i]))
	}
	return dtos, nil
}

func (s *cloudTimeBasedReplyService) PushByUser(ctx context.Context, user *models.User, inputs []CloudTimeBasedReplyUpsert) (CloudTimeBasedReplySyncResult, error) {
	result := CloudTimeBasedReplySyncResult{}

	for _, input := range inputs {
		if err := validateTimeBasedReplyInput(input.Payload); err != nil {
			return result, err
		}

		entryID := input.ID
		if entryID == "" {
			return result, ErrTimeBasedReplyMissingID
		}

		existing, err := s.replies.FindByUserIDAndReplyID(ctx, user.ID, entryID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		record := buildTimeBasedReplyRecord(input, 0, user.ID)

		if existing == nil {
			if err := s.replies.Create(ctx, record); err != nil {
				return result, err
			}
			result.Synced = append(result.Synced, makeTimeBasedReplyDTO(record))
		} else {

			if input.Version == existing.Version {
				continue
			}

			if input.Version < existing.Version {
				result.Conflicts = append(result.Conflicts, makeTimeBasedReplyDTO(existing))
				continue
			}

			record.ID = existing.ID
			if err := s.replies.Update(ctx, record); err != nil {
				return result, err
			}
			result.Synced = append(result.Synced, makeTimeBasedReplyDTO(record))
		}
	}

	return result, nil
}

func (s *cloudTimeBasedReplyService) ListEntriesByUser(ctx context.Context, user *models.User) ([]TimeBasedReplyEntryDTO, error) {
	records, err := s.replies.ListSinceByUserID(ctx, user.ID, time.Time{})
	if err != nil {
		return nil, err
	}

	dtos := make([]TimeBasedReplyEntryDTO, 0, len(records))
	for i := range records {
		if records[i].IsDeleted {
			continue
		}
		dto, err := recordToEntryDTO(&records[i])
		if err != nil {
			continue
		}
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudTimeBasedReplyService) UpsertEntryByUser(ctx context.Context, user *models.User, input TimeBasedReplyEntryInput) (TimeBasedReplyEntryDTO, error) {
	if strings.TrimSpace(input.ID) == "" {
		return TimeBasedReplyEntryDTO{}, ErrTimeBasedReplyMissingID
	}

	payload := map[string]any{
		"id":         input.ID,
		"name":       input.Name,
		"startTime":  input.StartTime,
		"endTime":    input.EndTime,
		"message":    input.Message,
		"daysOfWeek": input.DaysOfWeek,
		"enabled":    input.Enabled,
	}

	if err := validateTimeBasedReplyInput(payload); err != nil {
		return TimeBasedReplyEntryDTO{}, err
	}

	existing, err := s.replies.FindByUserIDAndReplyID(ctx, user.ID, input.ID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return TimeBasedReplyEntryDTO{}, err
	}

	now := time.Now().UTC()
	daysJSON, _ := json.Marshal(input.DaysOfWeek)

	if existing == nil {
		record := &models.CloudTimeBasedReply{
			TenantID:      user.TenantID,
			UserID:        user.ID,
			ReplyID:       input.ID,
			Name:          input.Name,
			StartTime:     input.StartTime,
			EndTime:       input.EndTime,
			Message:       input.Message,
			DaysOfWeek:    datatypes.JSON(daysJSON),
			Enabled:       input.Enabled,
			Version:       input.Version,
			DataUpdatedAt: now,
			Source:        "api",
			IsDeleted:     false,
		}
		if err := s.replies.Create(ctx, record); err != nil {
			return TimeBasedReplyEntryDTO{}, err
		}
		return recordToEntryDTO(record)
	}

	existing.Name = input.Name
	existing.StartTime = input.StartTime
	existing.EndTime = input.EndTime
	existing.Message = input.Message
	existing.DaysOfWeek = datatypes.JSON(daysJSON)
	existing.Enabled = input.Enabled
	existing.Version = input.Version
	existing.DataUpdatedAt = now
	existing.Source = "api"
	existing.IsDeleted = false

	if err := s.replies.Update(ctx, existing); err != nil {
		return TimeBasedReplyEntryDTO{}, err
	}

	return recordToEntryDTO(existing)
}

func (s *cloudTimeBasedReplyService) DeleteEntryByUser(ctx context.Context, user *models.User, replyID string) error {
	existing, err := s.replies.FindByUserIDAndReplyID(ctx, user.ID, replyID)
	if err != nil {
		return err
	}

	existing.IsDeleted = true
	existing.Version++
	existing.DataUpdatedAt = time.Now().UTC()
	existing.Source = "api"

	return s.replies.Update(ctx, existing)
}

// Helper functions

func makeTimeBasedReplyDTO(record *models.CloudTimeBasedReply) CloudTimeBasedReplyDTO {
	var daysOfWeek []int
	if len(record.DaysOfWeek) > 0 {
		_ = json.Unmarshal(record.DaysOfWeek, &daysOfWeek)
	}

	payload := map[string]any{
		"id":         record.ReplyID,
		"name":       record.Name,
		"startTime":  record.StartTime,
		"endTime":    record.EndTime,
		"message":    record.Message,
		"daysOfWeek": daysOfWeek,
		"enabled":    record.Enabled,
	}

	return CloudTimeBasedReplyDTO{
		ID:        record.ReplyID,
		Payload:   payload,
		UpdatedAt: record.DataUpdatedAt,
		Version:   record.Version,
		Deleted:   record.IsDeleted,
		Source:    record.Source,
	}
}

func buildTimeBasedReplyRecord(input CloudTimeBasedReplyUpsert, tenantID, userID uint) *models.CloudTimeBasedReply {
	payload := input.Payload

	name, _ := payload["name"].(string)
	startTime, _ := payload["startTime"].(string)
	endTime, _ := payload["endTime"].(string)
	message, _ := payload["message"].(string)
	enabled, _ := payload["enabled"].(bool)

	var daysOfWeek []int
	if days, ok := payload["daysOfWeek"].([]interface{}); ok {
		for _, d := range days {
			if day, ok := d.(float64); ok {
				daysOfWeek = append(daysOfWeek, int(day))
			}
		}
	}
	daysJSON, _ := json.Marshal(daysOfWeek)

	return &models.CloudTimeBasedReply{
		TenantID:      tenantID,
		UserID:        userID,
		ReplyID:       input.ID,
		Name:          name,
		StartTime:     startTime,
		EndTime:       endTime,
		Message:       message,
		DaysOfWeek:    datatypes.JSON(daysJSON),
		Enabled:       enabled,
		Version:       input.Version,
		DataUpdatedAt: input.UpdatedAt,
		Source:        "extension",
		IsDeleted:     input.Deleted,
	}
}

func recordToEntryDTO(record *models.CloudTimeBasedReply) (TimeBasedReplyEntryDTO, error) {
	var daysOfWeek []int
	if len(record.DaysOfWeek) > 0 {
		if err := json.Unmarshal(record.DaysOfWeek, &daysOfWeek); err != nil {
			return TimeBasedReplyEntryDTO{}, err
		}
	}

	return TimeBasedReplyEntryDTO{
		ID:         record.ReplyID,
		Name:       record.Name,
		StartTime:  record.StartTime,
		EndTime:    record.EndTime,
		Message:    record.Message,
		DaysOfWeek: daysOfWeek,
		Enabled:    record.Enabled,
		UpdatedAt:  record.DataUpdatedAt,
		Version:    record.Version,
		Source:     record.Source,
		Deleted:    record.IsDeleted,
	}, nil
}

func validateTimeBasedReplyInput(payload map[string]any) error {
	name, ok := payload["name"].(string)
	if !ok || strings.TrimSpace(name) == "" {
		return ErrTimeBasedReplyInvalidInput
	}

	startTime, ok := payload["startTime"].(string)
	if !ok || strings.TrimSpace(startTime) == "" {
		return ErrTimeBasedReplyInvalidInput
	}

	endTime, ok := payload["endTime"].(string)
	if !ok || strings.TrimSpace(endTime) == "" {
		return ErrTimeBasedReplyInvalidInput
	}

	message, ok := payload["message"].(string)
	if !ok || strings.TrimSpace(message) == "" {
		return ErrTimeBasedReplyInvalidInput
	}

	return nil
}
