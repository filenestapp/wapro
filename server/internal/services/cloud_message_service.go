package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/datatypes"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type CloudMessageDTO struct {
	ID        string         `json:"id"`
	Payload   map[string]any `json:"payload"`
	UpdatedAt time.Time      `json:"updatedAt"`
	Version   uint           `json:"version"`
	Deleted   bool           `json:"deleted"`
	Source    string         `json:"source"`
	CreatedAt time.Time      `json:"createdAt"`
}

type CloudMessageUpsert struct {
	ID        string         `json:"id"`
	Payload   map[string]any `json:"payload"`
	UpdatedAt time.Time      `json:"updatedAt"`
	Version   uint           `json:"version"`
	Deleted   bool           `json:"deleted"`
}

type CloudMessageSyncResult struct {
	Synced    []CloudMessageDTO `json:"synced"`
	Conflicts []CloudMessageDTO `json:"conflicts"`
}

type MessageTemplateInput struct {
	ID         string
	Template   string
	Subject    string
	Content    string
	IsActive   bool
	WorkflowID string
}

type MessageTemplateDTO struct {
	ID         string    `json:"id"`
	Template   string    `json:"template"`
	Subject    string    `json:"subject"`
	Content    string    `json:"content"`
	IsActive   bool      `json:"isActive"`
	WorkflowID string    `json:"workflowId"`
	UpdatedAt  time.Time `json:"updatedAt"`
	Version    uint      `json:"version"`
	Source     string    `json:"source"`
	Deleted    bool      `json:"deleted"`
}

var (
	ErrMessageInvalidInput = errors.New("error.messages.invalidInput")
	ErrMessageMissingID    = errors.New("error.messages.missingId")
)

type CloudMessageService interface {
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudMessageDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudMessageUpsert) (CloudMessageSyncResult, error)
	ListTemplates(ctx context.Context, tenant *models.Tenant) ([]MessageTemplateDTO, error)
	UpsertTemplate(ctx context.Context, tenant *models.Tenant, user *models.User, input MessageTemplateInput) (MessageTemplateDTO, error)
	DeleteTemplate(ctx context.Context, tenant *models.Tenant, user *models.User, messageID string) error
	// User-based methods
	ListTemplatesByUser(ctx context.Context, user *models.User) ([]MessageTemplateDTO, error)
	UpsertTemplateByUser(ctx context.Context, user *models.User, input MessageTemplateInput) (MessageTemplateDTO, error)
	DeleteTemplateByUser(ctx context.Context, user *models.User, messageID string) error
	PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudMessageDTO, error)
	PushByUser(ctx context.Context, user *models.User, inputs []CloudMessageUpsert) (CloudMessageSyncResult, error)
}

type cloudMessageService struct {
	messages repositories.CloudMessageRepository
}

func NewCloudMessageService(repo repositories.CloudMessageRepository) CloudMessageService {
	return &cloudMessageService{messages: repo}
}

func (s *cloudMessageService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudMessageDTO, error) {
	records, err := s.messages.ListSince(ctx, tenant.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudMessageDTO, 0, len(records))
	for i := range records {
		dto := makeMessageDTO(&records[i])
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudMessageService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudMessageUpsert) (CloudMessageSyncResult, error) {
	result := CloudMessageSyncResult{}

	for _, input := range inputs {
		if strings.TrimSpace(input.ID) == "" {
			continue
		}

		payload := messagePayloadFromMap(input.Payload)
		payloadJSON := encodeMessagePayload(payload)

		existing, err := s.messages.FindByMessageID(ctx, tenant.ID, input.ID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		if existing == nil || errors.Is(err, gorm.ErrRecordNotFound) {
			if !input.Deleted && payload.Template == "" && payload.Content == "" {
				// ignore empty payloads for brand-new records
				continue
			}

			record := &models.CloudMessage{
				TenantID:      tenant.ID,
				UserID:        user.ID,
				MessageID:     input.ID,
				Template:      payload.Template,
				Subject:       payload.Subject,
				Content:       payload.Content,
				IsActive:      payload.IsActive,
				DataUpdatedAt: input.UpdatedAt,
				Version:       maxUint(input.Version, 1),
				Source:        "client",
				IsDeleted:     input.Deleted,
				LegacyPayload: payloadJSON,
			}
			if err := s.messages.Create(ctx, record); err != nil {
				return result, err
			}
			result.Synced = append(result.Synced, makeMessageDTO(record))
			continue
		}

		hasPayloadUpdate := payload.Template != "" || payload.Content != ""
		if hasPayloadUpdate {
			existing.Template = payload.Template
			existing.Subject = payload.Subject
			existing.Content = payload.Content
			existing.IsActive = payload.IsActive
			existing.WorkflowID = payload.WorkflowID
			existing.LegacyPayload = payloadJSON
		}

		if input.UpdatedAt.After(existing.DataUpdatedAt) || input.Version > existing.Version || input.Deleted != existing.IsDeleted {
			existing.DataUpdatedAt = input.UpdatedAt
			existing.Version = maxUint(input.Version, existing.Version+1)
			existing.Source = "client"
			existing.IsDeleted = input.Deleted
			if err := s.messages.Update(ctx, existing); err != nil {
				return result, err
			}
			result.Synced = append(result.Synced, makeMessageDTO(existing))
			continue
		}

		if input.UpdatedAt.Equal(existing.DataUpdatedAt) && input.Version == existing.Version {
			result.Synced = append(result.Synced, makeMessageDTO(existing))
		} else {
			result.Conflicts = append(result.Conflicts, makeMessageDTO(existing))
		}
	}

	return result, nil
}

func (s *cloudMessageService) ListTemplates(ctx context.Context, tenant *models.Tenant) ([]MessageTemplateDTO, error) {
	records, err := s.messages.ListAll(ctx, tenant.ID)
	if err != nil {
		return nil, err
	}

	templates := make([]MessageTemplateDTO, 0, len(records))
	for i := range records {
		dto := makeMessageTemplateDTO(&records[i])
		if dto.Deleted {
			continue
		}
		templates = append(templates, dto)
	}
	return templates, nil
}

func (s *cloudMessageService) UpsertTemplate(ctx context.Context, tenant *models.Tenant, user *models.User, input MessageTemplateInput) (MessageTemplateDTO, error) {
	template := strings.TrimSpace(input.Template)
	content := strings.TrimSpace(input.Content)
	if template == "" || content == "" {
		return MessageTemplateDTO{}, ErrMessageInvalidInput
	}

	subject := strings.TrimSpace(input.Subject)
	if subject == "" {
		subject = template
	}

	messageID := strings.TrimSpace(input.ID)
	if messageID == "" {
		//messageID = fmt.Sprintf("msg_%d", time.Now().UnixNano())
		//error
		return MessageTemplateDTO{}, ErrMessageMissingID
	}

	payload := normalizeMessagePayload(messagePayload{
		Template:   template,
		Subject:    subject,
		Content:    content,
		IsActive:   input.IsActive,
		WorkflowID: input.WorkflowID,
	})
	payloadJSON := encodeMessagePayload(payload)

	existing, findErr := s.messages.FindByMessageID(ctx, tenant.ID, messageID)
	if findErr != nil && !errors.Is(findErr, gorm.ErrRecordNotFound) {
		return MessageTemplateDTO{}, findErr
	}

	now := time.Now().UTC()

	if existing == nil || errors.Is(findErr, gorm.ErrRecordNotFound) {
		record := &models.CloudMessage{
			TenantID:      tenant.ID,
			UserID:        user.ID,
			MessageID:     messageID,
			Template:      payload.Template,
			Subject:       payload.Subject,
			Content:       payload.Content,
			IsActive:      payload.IsActive,
			WorkflowID:    payload.WorkflowID,
			DataUpdatedAt: now,
			Version:       1,
			Source:        "admin",
			IsDeleted:     false,
			LegacyPayload: payloadJSON,
		}
		if err := s.messages.Create(ctx, record); err != nil {
			return MessageTemplateDTO{}, err
		}
		return makeMessageTemplateDTO(record), nil
	}

	existing.Template = payload.Template
	existing.Subject = payload.Subject
	existing.Content = payload.Content
	existing.IsActive = payload.IsActive
	existing.WorkflowID = payload.WorkflowID
	existing.LegacyPayload = payloadJSON
	existing.DataUpdatedAt = now
	existing.Version = maxUint(existing.Version+1, 1)
	existing.Source = "admin"
	existing.IsDeleted = false

	if err := s.messages.Update(ctx, existing); err != nil {
		return MessageTemplateDTO{}, err
	}

	return makeMessageTemplateDTO(existing), nil
}

func (s *cloudMessageService) DeleteTemplate(ctx context.Context, tenant *models.Tenant, user *models.User, messageID string) error {
	if strings.TrimSpace(messageID) == "" {
		return ErrMessageMissingID
	}

	existing, err := s.messages.FindByMessageID(ctx, tenant.ID, messageID)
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

	return s.messages.Update(ctx, existing)
}

func makeMessageDTO(record *models.CloudMessage) CloudMessageDTO {
	payload := messagePayloadFromRecord(record)
	return CloudMessageDTO{
		ID:        record.MessageID,
		Payload:   messagePayloadToMap(payload),
		UpdatedAt: record.DataUpdatedAt,
		Version:   record.Version,
		Deleted:   record.IsDeleted,
		Source:    record.Source,
		CreatedAt: record.CreatedAt,
	}
}

func makeMessageTemplateDTO(record *models.CloudMessage) MessageTemplateDTO {
	payload := messagePayloadFromRecord(record)
	return MessageTemplateDTO{
		ID:         record.MessageID,
		Template:   payload.Template,
		Subject:    payload.Subject,
		Content:    payload.Content,
		IsActive:   payload.IsActive,
		WorkflowID: payload.WorkflowID,
		UpdatedAt:  record.DataUpdatedAt,
		Version:    record.Version,
		Source:     record.Source,
		Deleted:    record.IsDeleted,
	}
}

type messagePayload struct {
	Template   string `json:"template"`
	Subject    string `json:"subject"`
	Content    string `json:"content"`
	IsActive   bool   `json:"isActive"`
	WorkflowID string `json:"workflowId"`
}

func normalizeMessagePayload(payload messagePayload) messagePayload {
	payload.Template = strings.TrimSpace(payload.Template)
	payload.Subject = strings.TrimSpace(payload.Subject)
	payload.Content = strings.TrimSpace(payload.Content)
	if payload.Template != "" && payload.Subject == "" {
		payload.Subject = payload.Template
	}
	return payload
}

func messagePayloadFromRecord(record *models.CloudMessage) messagePayload {
	payload := normalizeMessagePayload(messagePayload{
		Template:   record.Template,
		Subject:    record.Subject,
		Content:    record.Content,
		IsActive:   record.IsActive,
		WorkflowID: record.WorkflowID,
	})

	if payload.Template != "" || payload.Content != "" {
		return payload
	}

	return decodeMessagePayload(record.LegacyPayload)
}

func messagePayloadFromMap(data map[string]any) messagePayload {
	if data == nil {
		return messagePayload{IsActive: true}
	}

	payload := messagePayload{IsActive: true}
	if template, ok := data["template"]; ok {
		payload.Template = toTrimmedString(template)
	}
	if subject, ok := data["subject"]; ok {
		payload.Subject = toTrimmedString(subject)
	}
	if content, ok := data["content"]; ok {
		payload.Content = toTrimmedString(content)
	}
	if isActive, ok := data["isActive"]; ok {
		payload.IsActive = toBool(isActive, true)
	}
	if workflowId, ok := data["workflowId"]; ok {
		payload.WorkflowID = toTrimmedString(workflowId)
	}

	return normalizeMessagePayload(payload)
}

func messagePayloadToMap(payload messagePayload) map[string]any {
	return map[string]any{
		"template":   payload.Template,
		"subject":    payload.Subject,
		"content":    payload.Content,
		"isActive":   payload.IsActive,
		"workflowId": payload.WorkflowID,
	}
}

func encodeMessagePayload(payload messagePayload) datatypes.JSON {
	data, err := json.Marshal(messagePayloadToMap(payload))
	if err != nil {
		return nil
	}
	return datatypes.JSON(data)
}

func decodeMessagePayload(raw []byte) messagePayload {
	payload := messagePayload{IsActive: true}
	if len(raw) == 0 {
		return payload
	}
	_ = json.Unmarshal(raw, &payload)
	payload.IsActive = toBool(payload.IsActive, true)
	return normalizeMessagePayload(payload)
}

func toTrimmedString(value any) string {
	switch v := value.(type) {
	case string:
		return strings.TrimSpace(v)
	case fmt.Stringer:
		return strings.TrimSpace(v.String())
	default:
		if value == nil {
			return ""
		}
		return strings.TrimSpace(fmt.Sprint(value))
	}
}

func toBool(value any, fallback bool) bool {
	switch v := value.(type) {
	case bool:
		return v
	case string:
		trimmed := strings.TrimSpace(strings.ToLower(v))
		if trimmed == "true" || trimmed == "1" {
			return true
		}
		if trimmed == "false" || trimmed == "0" {
			return false
		}
	case float64:
		return v != 0
	case int:
		return v != 0
	case int64:
		return v != 0
	}
	return fallback
}

// User-based methods implementation

func (s *cloudMessageService) ListTemplatesByUser(ctx context.Context, user *models.User) ([]MessageTemplateDTO, error) {
	records, err := s.messages.ListAllByUserID(ctx, user.ID)
	if err != nil {
		return nil, err
	}

	templates := make([]MessageTemplateDTO, 0, len(records))
	for i := range records {
		if !records[i].IsDeleted {
			dto := makeMessageTemplateDTO(&records[i])
			templates = append(templates, dto)
		}
	}
	return templates, nil
}

func (s *cloudMessageService) UpsertTemplateByUser(ctx context.Context, user *models.User, input MessageTemplateInput) (MessageTemplateDTO, error) {
	template := strings.TrimSpace(input.Template)
	content := strings.TrimSpace(input.Content)
	if template == "" || content == "" {
		return MessageTemplateDTO{}, ErrMessageInvalidInput
	}

	subject := strings.TrimSpace(input.Subject)
	if subject == "" {
		subject = template
	}

	messageID := strings.TrimSpace(input.ID)
	if messageID == "" {
		// messageID = fmt.Sprintf("msg_%d", time.Now().UnixNano())
		//error
		return MessageTemplateDTO{}, ErrMessageMissingID
	}

	payload := normalizeMessagePayload(messagePayload{
		Template:   template,
		Subject:    subject,
		Content:    content,
		IsActive:   input.IsActive,
		WorkflowID: input.WorkflowID,
	})
	payloadJSON := encodeMessagePayload(payload)

	existing, findErr := s.messages.FindByUserIDAndMessageID(ctx, user.ID, messageID)
	if findErr != nil && !errors.Is(findErr, gorm.ErrRecordNotFound) {
		return MessageTemplateDTO{}, findErr
	}

	// Ensure we only update templates belonging to this user
	if existing != nil && existing.UserID != user.ID {
		return MessageTemplateDTO{}, fmt.Errorf("template does not belong to user")
	}

	now := time.Now().UTC()

	if existing == nil || errors.Is(findErr, gorm.ErrRecordNotFound) {
		record := &models.CloudMessage{
			TenantID:      user.TenantID,
			UserID:        user.ID,
			MessageID:     messageID,
			Template:      payload.Template,
			Subject:       payload.Subject,
			Content:       payload.Content,
			IsActive:      payload.IsActive,
			DataUpdatedAt: now,
			Version:       1,
			Source:        "admin",
			IsDeleted:     false,
			LegacyPayload: payloadJSON,
		}
		if err := s.messages.Create(ctx, record); err != nil {
			return MessageTemplateDTO{}, err
		}
		return makeMessageTemplateDTO(record), nil
	}

	existing.Template = payload.Template
	existing.Subject = payload.Subject
	existing.Content = payload.Content
	existing.IsActive = payload.IsActive
	existing.WorkflowID = payload.WorkflowID
	existing.LegacyPayload = payloadJSON
	existing.DataUpdatedAt = now
	existing.Version = maxUint(existing.Version+1, 1)
	existing.Source = "admin"
	existing.IsDeleted = false

	if err := s.messages.Update(ctx, existing); err != nil {
		return MessageTemplateDTO{}, err
	}

	return makeMessageTemplateDTO(existing), nil
}

func (s *cloudMessageService) DeleteTemplateByUser(ctx context.Context, user *models.User, messageID string) error {
	if strings.TrimSpace(messageID) == "" {
		return ErrMessageMissingID
	}

	existing, err := s.messages.FindByUserIDAndMessageID(ctx, user.ID, messageID)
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

	return s.messages.Update(ctx, existing)
}

func (s *cloudMessageService) PullByUser(ctx context.Context, user *models.User, since time.Time) ([]CloudMessageDTO, error) {
	records, err := s.messages.ListSinceByUserID(ctx, user.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudMessageDTO, 0, len(records))
	for i := range records {
		dto := makeMessageDTO(&records[i])
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudMessageService) PushByUser(ctx context.Context, user *models.User, inputs []CloudMessageUpsert) (CloudMessageSyncResult, error) {
	result := CloudMessageSyncResult{}

	for _, input := range inputs {
		if strings.TrimSpace(input.ID) == "" {
			continue
		}

		payload := messagePayloadFromMap(input.Payload)
		payloadJSON := encodeMessagePayload(payload)

		existing, err := s.messages.FindByUserIDAndMessageID(ctx, user.ID, input.ID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		if existing == nil || errors.Is(err, gorm.ErrRecordNotFound) {
			if !input.Deleted && payload.Template == "" && payload.Content == "" {
				// ignore empty payloads for brand-new records
				continue
			}

			record := &models.CloudMessage{
				TenantID:      user.TenantID,
				UserID:        user.ID,
				MessageID:     input.ID,
				Template:      payload.Template,
				Subject:       payload.Subject,
				Content:       payload.Content,
				IsActive:      payload.IsActive,
				WorkflowID:    payload.WorkflowID,
				DataUpdatedAt: input.UpdatedAt,
				Version:       maxUint(input.Version, 1),
				Source:        "client",
				IsDeleted:     input.Deleted,
				LegacyPayload: payloadJSON,
			}
			if err := s.messages.Create(ctx, record); err != nil {
				return result, err
			}
			result.Synced = append(result.Synced, makeMessageDTO(record))
			continue
		}

		if input.Version == existing.Version {
			continue
		}

		if input.Version < existing.Version {
			result.Conflicts = append(result.Conflicts, makeMessageDTO(existing))
			continue
		}

		hasPayloadUpdate := payload.Template != "" || payload.Content != ""
		if hasPayloadUpdate {
			existing.Template = payload.Template
			existing.Subject = payload.Subject
			existing.Content = payload.Content
			existing.IsActive = payload.IsActive
			existing.WorkflowID = payload.WorkflowID
			existing.LegacyPayload = payloadJSON
		}

		existing.DataUpdatedAt = input.UpdatedAt
		existing.Version = maxUint(input.Version, existing.Version+1)
		existing.Source = "client"
		existing.IsDeleted = input.Deleted
		if err := s.messages.Update(ctx, existing); err != nil {
			return result, err
		}
		result.Synced = append(result.Synced, makeMessageDTO(existing))
	}

	return result, nil
}
