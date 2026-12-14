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

type CloudKnowledgeDTO struct {
	ID        string         `json:"id"`
	Payload   map[string]any `json:"payload"`
	UpdatedAt time.Time      `json:"updatedAt"`
	Version   uint           `json:"version"`
	Deleted   bool           `json:"deleted"`
	Source    string         `json:"source"`
}

type CloudKnowledgeUpsert struct {
	ID        string         `json:"id"`
	Payload   map[string]any `json:"payload"`
	UpdatedAt time.Time      `json:"updatedAt"`
	Version   uint           `json:"version"`
	Deleted   bool           `json:"deleted"`
}

type CloudKnowledgeSyncResult struct {
	Synced    []CloudKnowledgeDTO `json:"synced"`
	Conflicts []CloudKnowledgeDTO `json:"conflicts"`
}

type KnowledgeEntryInput struct {
	ID         string    `json:"id"`
	Title      string    `json:"title"`
	Answer     string    `json:"answer"`
	AnswerType string    `json:"answerType"`
	WorkflowID string    `json:"workflowId"`
	Tags       []string  `json:"tags"`
	UpdatedAt  time.Time `json:"updatedAt"`
	Version    int       `json:"version"`
}

type KnowledgeEntryDTO struct {
	ID         string    `json:"id"`
	Title      string    `json:"title"`
	Answer     string    `json:"answer"`
	AnswerType string    `json:"answerType"`
	WorkflowID string    `json:"workflowId"`
	Tags       []string  `json:"tags"`
	UpdatedAt  time.Time `json:"updatedAt"`
	Version    uint      `json:"version"`
	Source     string    `json:"source"`
	Deleted    bool      `json:"deleted"`
}

var (
	ErrKnowledgeInvalidInput = errors.New("error.knowledge.invalidInput")
	ErrKnowledgeMissingID    = errors.New("error.knowledge.missingId")
)

type CloudKnowledgeService interface {
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudKnowledgeDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudKnowledgeUpsert) (CloudKnowledgeSyncResult, error)
	ListEntries(ctx context.Context, tenant *models.Tenant) ([]KnowledgeEntryDTO, error)
	UpsertEntry(ctx context.Context, tenant *models.Tenant, user *models.User, input KnowledgeEntryInput) (KnowledgeEntryDTO, error)
	DeleteEntry(ctx context.Context, tenant *models.Tenant, user *models.User, entryID string) error
	// User-based methods
	ListEntriesByUser(ctx context.Context, user *models.User) ([]KnowledgeEntryDTO, error)
	UpsertEntryByUser(ctx context.Context, user *models.User, input KnowledgeEntryInput) (KnowledgeEntryDTO, error)
	DeleteEntryByUser(ctx context.Context, user *models.User, entryID string) error
	PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudKnowledgeDTO, error)
	PushByUser(ctx context.Context, user *models.User, inputs []CloudKnowledgeUpsert) (CloudKnowledgeSyncResult, error)
}

type cloudKnowledgeService struct {
	entries repositories.CloudKnowledgeRepository
}

func NewCloudKnowledgeService(repo repositories.CloudKnowledgeRepository) CloudKnowledgeService {
	return &cloudKnowledgeService{entries: repo}
}

func (s *cloudKnowledgeService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudKnowledgeDTO, error) {
	records, err := s.entries.ListSince(ctx, tenant.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudKnowledgeDTO, 0, len(records))
	for i := range records {
		dtos = append(dtos, makeKnowledgeDTO(&records[i]))
	}
	return dtos, nil
}

func (s *cloudKnowledgeService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudKnowledgeUpsert) (CloudKnowledgeSyncResult, error) {
	result := CloudKnowledgeSyncResult{}

	for _, input := range inputs {
		if strings.TrimSpace(input.ID) == "" {
			continue
		}

		payload := knowledgePayloadFromMap(input.Payload)
		payloadJSON := encodeKnowledgePayload(payload)

		existing, err := s.entries.FindByEntryID(ctx, tenant.ID, input.ID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		if existing == nil || errors.Is(err, gorm.ErrRecordNotFound) {
			if !input.Deleted && payload.Title == "" && payload.Answer == "" {
				continue
			}

			record := &models.CloudKnowledgeEntry{
				TenantID:      tenant.ID,
				UserID:        user.ID,
				EntryID:       input.ID,
				Title:         payload.Title,
				Answer:        payload.Answer,
				AnswerType:    payload.AnswerType,
				WorkflowID:    payload.WorkflowID,
				Tags:          encodeTags(payload.Tags),
				DataUpdatedAt: input.UpdatedAt,
				Version:       maxUint(input.Version, 1),
				Source:        "client",
				IsDeleted:     input.Deleted,
				LegacyPayload: payloadJSON,
			}
			if err := s.entries.Create(ctx, record); err != nil {
				return result, err
			}
			result.Synced = append(result.Synced, makeKnowledgeDTO(record))
			continue
		}

		if payload.Title != "" {
			existing.Title = payload.Title
		}
		if payload.Answer != "" {
			existing.Answer = payload.Answer
		}
		if payload.AnswerType != "" {
			existing.AnswerType = payload.AnswerType
		}
		if payload.WorkflowID != "" {
			existing.WorkflowID = payload.WorkflowID
		}
		if len(payload.Tags) > 0 {
			existing.Tags = encodeTags(payload.Tags)
		} else if input.Payload != nil {
			if _, ok := input.Payload["tags"]; ok {
				existing.Tags = encodeTags([]string{})
			}
		}
		existing.LegacyPayload = payloadJSON

		if input.UpdatedAt.After(existing.DataUpdatedAt) || input.Version > existing.Version || input.Deleted != existing.IsDeleted {
			existing.DataUpdatedAt = input.UpdatedAt
			existing.Version = maxUint(input.Version, existing.Version+1)
			existing.Source = "client"
			existing.IsDeleted = input.Deleted
			if err := s.entries.Update(ctx, existing); err != nil {
				return result, err
			}
			result.Synced = append(result.Synced, makeKnowledgeDTO(existing))
			continue
		}

		if input.UpdatedAt.Equal(existing.DataUpdatedAt) && input.Version == existing.Version {
			result.Synced = append(result.Synced, makeKnowledgeDTO(existing))
		} else {
			result.Conflicts = append(result.Conflicts, makeKnowledgeDTO(existing))
		}
	}

	return result, nil
}

func (s *cloudKnowledgeService) ListEntries(ctx context.Context, tenant *models.Tenant) ([]KnowledgeEntryDTO, error) {
	records, err := s.entries.ListSince(ctx, tenant.ID, time.Time{})
	if err != nil {
		return nil, err
	}

	entries := make([]KnowledgeEntryDTO, 0, len(records))
	for i := range records {
		dto := makeKnowledgeEntryDTO(&records[i])
		if dto.Deleted {
			continue
		}
		entries = append(entries, dto)
	}
	return entries, nil
}

func (s *cloudKnowledgeService) UpsertEntry(ctx context.Context, tenant *models.Tenant, user *models.User, input KnowledgeEntryInput) (KnowledgeEntryDTO, error) {
	if strings.TrimSpace(input.Title) == "" || strings.TrimSpace(input.Answer) == "" {
		return KnowledgeEntryDTO{}, ErrKnowledgeInvalidInput
	}

	entryID := strings.TrimSpace(input.ID)
	if entryID == "" {
		//entryID = fmt.Sprintf("kb_%d", time.Now().UnixNano())
		//error
		return KnowledgeEntryDTO{}, ErrKnowledgeMissingID
	}

	payload := knowledgePayload{
		Title:      strings.TrimSpace(input.Title),
		Answer:     strings.TrimSpace(input.Answer),
		AnswerType: input.AnswerType,
		WorkflowID: input.WorkflowID,
		Tags:       normalizeTags(input.Tags),
	}
	payloadJSON := encodeKnowledgePayload(payload)

	existing, findErr := s.entries.FindByEntryID(ctx, tenant.ID, entryID)
	if findErr != nil && !errors.Is(findErr, gorm.ErrRecordNotFound) {
		return KnowledgeEntryDTO{}, findErr
	}

	now := time.Now().UTC()

	if existing == nil || errors.Is(findErr, gorm.ErrRecordNotFound) {
		record := &models.CloudKnowledgeEntry{
			TenantID:      tenant.ID,
			UserID:        user.ID,
			EntryID:       entryID,
			Title:         payload.Title,
			Answer:        payload.Answer,
			AnswerType:    payload.AnswerType,
			WorkflowID:    payload.WorkflowID,
			Tags:          encodeTags(payload.Tags),
			DataUpdatedAt: now,
			Version:       1,
			Source:        "admin",
			IsDeleted:     false,
			LegacyPayload: payloadJSON,
		}
		if err := s.entries.Create(ctx, record); err != nil {
			return KnowledgeEntryDTO{}, err
		}
		return makeKnowledgeEntryDTO(record), nil
	}

	existing.Title = payload.Title
	existing.Answer = payload.Answer
	existing.AnswerType = payload.AnswerType
	existing.WorkflowID = payload.WorkflowID
	existing.Tags = encodeTags(payload.Tags)
	existing.LegacyPayload = payloadJSON
	existing.DataUpdatedAt = now
	existing.Version = maxUint(existing.Version+1, 1)
	existing.Source = "admin"
	existing.IsDeleted = false

	if err := s.entries.Update(ctx, existing); err != nil {
		return KnowledgeEntryDTO{}, err
	}

	return makeKnowledgeEntryDTO(existing), nil
}

func (s *cloudKnowledgeService) DeleteEntry(ctx context.Context, tenant *models.Tenant, user *models.User, entryID string) error {
	if strings.TrimSpace(entryID) == "" {
		return ErrKnowledgeMissingID
	}

	existing, err := s.entries.FindByEntryID(ctx, tenant.ID, entryID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		return err
	}

	existing.IsDeleted = true
	existing.Source = "admin"
	existing.DataUpdatedAt = time.Now().UTC()
	existing.Version = maxUint(existing.Version+1, 1)

	return s.entries.Update(ctx, existing)
}

func makeKnowledgeDTO(record *models.CloudKnowledgeEntry) CloudKnowledgeDTO {
	payload := knowledgePayloadFromRecord(record)
	return CloudKnowledgeDTO{
		ID:        record.EntryID,
		Payload:   knowledgePayloadToMap(payload),
		UpdatedAt: record.DataUpdatedAt,
		Version:   record.Version,
		Deleted:   record.IsDeleted,
		Source:    record.Source,
	}
}

func makeKnowledgeEntryDTO(record *models.CloudKnowledgeEntry) KnowledgeEntryDTO {
	payload := knowledgePayloadFromRecord(record)
	return KnowledgeEntryDTO{
		ID:         record.EntryID,
		Title:      payload.Title,
		Answer:     payload.Answer,
		AnswerType: payload.AnswerType,
		WorkflowID: payload.WorkflowID,
		Tags:       payload.Tags,
		UpdatedAt:  record.DataUpdatedAt,
		Version:    record.Version,
		Source:     record.Source,
		Deleted:    record.IsDeleted,
	}
}

type knowledgePayload struct {
	Title      string
	Answer     string
	AnswerType string
	WorkflowID string
	Tags       []string
}

func knowledgePayloadFromMap(data map[string]any) knowledgePayload {
	payload := knowledgePayload{}
	if data == nil {
		return payload
	}

	if title, ok := data["title"]; ok {
		payload.Title = toTrimmedString(title)
	}
	if answer, ok := data["answer"]; ok {
		payload.Answer = toTrimmedString(answer)
	}
	if answerType, ok := data["answerType"]; ok {
		payload.AnswerType = toTrimmedString(answerType)
	}
	if workflowId, ok := data["workflowId"]; ok {
		payload.WorkflowID = toTrimmedString(workflowId)
	}
	if tags, ok := data["tags"]; ok {
		payload.Tags = normalizeTags(stringSliceFromAny(tags))
	}

	return payload
}

func knowledgePayloadFromRecord(record *models.CloudKnowledgeEntry) knowledgePayload {
	payload := knowledgePayload{
		Title:      strings.TrimSpace(record.Title),
		Answer:     strings.TrimSpace(record.Answer),
		AnswerType: strings.TrimSpace(record.AnswerType),
		WorkflowID: strings.TrimSpace(record.WorkflowID),
		Tags:       decodeTags(record.Tags),
	}

	if payload.Title != "" || payload.Answer != "" || payload.AnswerType != "" || payload.WorkflowID != "" || len(payload.Tags) > 0 {
		return payload
	}

	legacy := decodeKnowledgePayload(record.LegacyPayload)
	if payload.Title == "" {
		payload.Title = legacy.Title
	}
	if payload.Answer == "" {
		payload.Answer = legacy.Answer
	}
	if payload.AnswerType == "" {
		payload.AnswerType = legacy.AnswerType
	}
	if payload.WorkflowID == "" {
		payload.WorkflowID = legacy.WorkflowID
	}
	if len(payload.Tags) == 0 {
		payload.Tags = legacy.Tags
	}
	return payload
}

func knowledgePayloadToMap(payload knowledgePayload) map[string]any {
	return map[string]any{
		"title":      payload.Title,
		"answer":     payload.Answer,
		"answerType": payload.AnswerType,
		"workflowId": payload.WorkflowID,
		"tags": func(tags []string) []string {
			if len(tags) == 0 {
				return []string{}
			}
			clone := make([]string, len(tags))
			copy(clone, tags)
			return clone
		}(payload.Tags),
	}
}

func encodeKnowledgePayload(payload knowledgePayload) datatypes.JSON {
	data, err := json.Marshal(knowledgePayloadToMap(payload))
	if err != nil {
		return nil
	}
	return datatypes.JSON(data)
}

func decodeKnowledgePayload(raw []byte) knowledgePayload {
	if len(raw) == 0 {
		return knowledgePayload{}
	}
	payload := struct {
		Title      string   `json:"title"`
		Answer     string   `json:"answer"`
		AnswerType string   `json:"answerType"`
		WorkflowID string   `json:"workflowId"`
		Tags       []string `json:"tags"`
	}{}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return knowledgePayload{}
	}
	return knowledgePayload{
		Title:      strings.TrimSpace(payload.Title),
		Answer:     strings.TrimSpace(payload.Answer),
		AnswerType: strings.TrimSpace(payload.AnswerType),
		WorkflowID: strings.TrimSpace(payload.WorkflowID),
		Tags:       normalizeTags(payload.Tags),
	}
}

func encodeTags(tags []string) datatypes.JSON {
	clean := normalizeTags(tags)
	data, err := json.Marshal(clean)
	if err != nil {
		return datatypes.JSON("[]")
	}
	return datatypes.JSON(data)
}

func decodeTags(raw datatypes.JSON) []string {
	if len(raw) == 0 {
		return []string{}
	}
	var tags []string
	if err := json.Unmarshal(raw, &tags); err != nil {
		return []string{}
	}
	return normalizeTags(tags)
}

func normalizeTags(tags []string) []string {
	if len(tags) == 0 {
		return []string{}
	}
	sanitized := make([]string, 0, len(tags))
	seen := make(map[string]struct{})
	for _, tag := range tags {
		trimmed := strings.TrimSpace(tag)
		if trimmed == "" {
			continue
		}
		lowered := strings.ToLower(trimmed)
		if _, exists := seen[lowered]; exists {
			continue
		}
		seen[lowered] = struct{}{}
		sanitized = append(sanitized, trimmed)
	}
	return sanitized
}

// User-based methods implementation

func (s *cloudKnowledgeService) ListEntriesByUser(ctx context.Context, user *models.User) ([]KnowledgeEntryDTO, error) {
	records, err := s.entries.ListSinceByUserID(ctx, user.ID, time.Time{})
	if err != nil {
		return nil, err
	}

	entries := make([]KnowledgeEntryDTO, 0, len(records))
	for i := range records {
		if !records[i].IsDeleted {
			dto := makeKnowledgeEntryDTO(&records[i])
			entries = append(entries, dto)
		}
	}
	return entries, nil
}

func (s *cloudKnowledgeService) UpsertEntryByUser(ctx context.Context, user *models.User, input KnowledgeEntryInput) (KnowledgeEntryDTO, error) {
	if strings.TrimSpace(input.Title) == "" || strings.TrimSpace(input.Answer) == "" {
		return KnowledgeEntryDTO{}, ErrKnowledgeInvalidInput
	}

	entryID := strings.TrimSpace(input.ID)
	if entryID == "" {
		// entryID = fmt.Sprintf("kb_%d", time.Now().UnixNano())
		//error
		return KnowledgeEntryDTO{}, ErrKnowledgeMissingID
	}

	payload := knowledgePayload{
		Title:      strings.TrimSpace(input.Title),
		Answer:     strings.TrimSpace(input.Answer),
		AnswerType: input.AnswerType,
		WorkflowID: input.WorkflowID,
		Tags:       normalizeTags(input.Tags),
	}
	payloadJSON := encodeKnowledgePayload(payload)

	existing, findErr := s.entries.FindByUserIDAndEntryID(ctx, user.ID, entryID)
	if findErr != nil && !errors.Is(findErr, gorm.ErrRecordNotFound) {
		return KnowledgeEntryDTO{}, findErr
	}

	now := time.Now().UTC()

	if existing == nil || errors.Is(findErr, gorm.ErrRecordNotFound) {
		record := &models.CloudKnowledgeEntry{
			TenantID:      user.TenantID,
			UserID:        user.ID,
			EntryID:       entryID,
			Title:         payload.Title,
			Answer:        payload.Answer,
			AnswerType:    payload.AnswerType,
			WorkflowID:    payload.WorkflowID,
			Tags:          encodeTags(payload.Tags),
			DataUpdatedAt: now,
			Version:       1,
			Source:        "client",
			IsDeleted:     false,
			LegacyPayload: payloadJSON,
		}
		if err := s.entries.Create(ctx, record); err != nil {
			return KnowledgeEntryDTO{}, err
		}
		return makeKnowledgeEntryDTO(record), nil
	}

	existing.Title = payload.Title
	existing.Answer = payload.Answer
	existing.AnswerType = payload.AnswerType
	existing.WorkflowID = payload.WorkflowID
	existing.Tags = encodeTags(payload.Tags)
	existing.LegacyPayload = payloadJSON
	existing.DataUpdatedAt = now
	existing.Version = maxUint(existing.Version+1, 1)
	existing.Source = "admin"
	existing.IsDeleted = false

	if err := s.entries.Update(ctx, existing); err != nil {
		return KnowledgeEntryDTO{}, err
	}

	return makeKnowledgeEntryDTO(existing), nil
}

func (s *cloudKnowledgeService) DeleteEntryByUser(ctx context.Context, user *models.User, entryID string) error {
	if strings.TrimSpace(entryID) == "" {
		return ErrKnowledgeMissingID
	}

	existing, err := s.entries.FindByUserIDAndEntryID(ctx, user.ID, entryID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		return err
	}

	existing.IsDeleted = true
	existing.DataUpdatedAt = time.Now().UTC()
	existing.Version = maxUint(existing.Version+1, 1)

	return s.entries.Update(ctx, existing)
}

func (s *cloudKnowledgeService) PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudKnowledgeDTO, error) {
	records, err := s.entries.ListSinceByUserID(ctx, user.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudKnowledgeDTO, 0, len(records))
	for i := range records {
		dtos = append(dtos, makeKnowledgeDTO(&records[i]))
	}
	return dtos, nil
}

func (s *cloudKnowledgeService) PushByUser(ctx context.Context, user *models.User, inputs []CloudKnowledgeUpsert) (CloudKnowledgeSyncResult, error) {
	result := CloudKnowledgeSyncResult{}

	for _, input := range inputs {
		if strings.TrimSpace(input.ID) == "" {
			continue
		}

		payload := knowledgePayloadFromMap(input.Payload)
		payloadJSON := encodeKnowledgePayload(payload)

		existing, err := s.entries.FindByUserIDAndEntryID(ctx, user.ID, input.ID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		if existing == nil || errors.Is(err, gorm.ErrRecordNotFound) {
			if !input.Deleted && payload.Title == "" && payload.Answer == "" {
				continue
			}

			record := &models.CloudKnowledgeEntry{
				TenantID:      user.TenantID,
				UserID:        user.ID,
				EntryID:       input.ID,
				Title:         payload.Title,
				Answer:        payload.Answer,
				AnswerType:    payload.AnswerType,
				WorkflowID:    payload.WorkflowID,
				Tags:          encodeTags(payload.Tags),
				DataUpdatedAt: input.UpdatedAt,
				Version:       maxUint(input.Version, 1),
				Source:        "client",
				IsDeleted:     input.Deleted,
				LegacyPayload: payloadJSON,
			}
			if err := s.entries.Create(ctx, record); err != nil {
				return result, err
			}
			result.Synced = append(result.Synced, makeKnowledgeDTO(record))
			continue
		}

		if input.Version == existing.Version {
			continue
		}
		if input.Version < existing.Version {
			result.Conflicts = append(result.Conflicts, makeKnowledgeDTO(existing))
			continue
		}

		if payload.Title != "" {
			existing.Title = payload.Title
		}
		if payload.Answer != "" {
			existing.Answer = payload.Answer
		}
		if payload.AnswerType != "" {
			existing.AnswerType = payload.AnswerType
		}
		if payload.WorkflowID != "" {
			existing.WorkflowID = payload.WorkflowID
		}
		if len(payload.Tags) > 0 {
			existing.Tags = encodeTags(payload.Tags)
		} else if input.Payload != nil {
			if _, ok := input.Payload["tags"]; ok {
				existing.Tags = encodeTags([]string{})
			}
		}
		existing.LegacyPayload = payloadJSON

		existing.DataUpdatedAt = input.UpdatedAt
		existing.Version = maxUint(input.Version, existing.Version+1)
		existing.Source = "client"
		existing.IsDeleted = input.Deleted
		if err := s.entries.Update(ctx, existing); err != nil {
			return result, err
		}
		result.Synced = append(result.Synced, makeKnowledgeDTO(existing))
	}

	return result, nil
}
