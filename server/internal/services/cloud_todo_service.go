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

type CloudTodoDTO struct {
	ID        string         `json:"id"`
	Payload   map[string]any `json:"payload"`
	UpdatedAt time.Time      `json:"updatedAt"`
	Version   uint           `json:"version"`
	Deleted   bool           `json:"deleted"`
	Source    string         `json:"source"`
}

type CloudTodoUpsert struct {
	ID        string         `json:"id"`
	Payload   map[string]any `json:"payload"`
	UpdatedAt time.Time      `json:"updatedAt"`
	Version   uint           `json:"version"`
	Deleted   bool           `json:"deleted"`
}

type CloudTodoSyncResult struct {
	Synced    []CloudTodoDTO `json:"synced"`
	Conflicts []CloudTodoDTO `json:"conflicts"`
}

type TodoInput struct {
	ID         string
	Title      string
	Completed  bool
	ContactIDs []string
	DueDate    *time.Time
	Version    uint
	// Auto-execution fields
	AutoExecute     bool       `json:"autoExecute"`
	ExecutionConfig any        `json:"executionConfig"`
	Executed        bool       `json:"executed"`
	ExecutedAt      *time.Time `json:"executedAt"`
	ExecutionError  string     `json:"executionError"`
	// Message link field
	MessageID string `json:"messageId"`
}

type TodoDTO struct {
	ID         string     `json:"id"`
	Title      string     `json:"title"`
	Completed  bool       `json:"completed"`
	ContactIDs []string   `json:"contactIds"`
	DueDate    *time.Time `json:"dueDate"`
	UpdatedAt  time.Time  `json:"updatedAt"`
	Version    uint       `json:"version"`
	Source     string     `json:"source"`
	Deleted    bool       `json:"deleted"`
	// Auto-execution fields
	AutoExecute     bool       `json:"autoExecute"`
	ExecutionConfig any        `json:"executionConfig"`
	Executed        bool       `json:"executed"`
	ExecutedAt      *time.Time `json:"executedAt"`
	ExecutionError  string     `json:"executionError"`
	// Message link field
	MessageID string `json:"messageId"`
}

var (
	ErrTodoInvalidInput = errors.New("error.todos.invalidInput")
	ErrTodoMissingID    = errors.New("error.todos.missingId")
)

type CloudTodoService interface {
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudTodoDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudTodoUpsert) (CloudTodoSyncResult, error)
	PushByUser(ctx context.Context, user *models.User, inputs []CloudTodoUpsert) (CloudTodoSyncResult, error)
	ListTodos(ctx context.Context, tenant *models.Tenant) ([]TodoDTO, error)
	UpsertTodo(ctx context.Context, tenant *models.Tenant, user *models.User, input TodoInput) (TodoDTO, error)
	DeleteTodo(ctx context.Context, tenant *models.Tenant, user *models.User, todoID string) error

	// User-based methods (optimized for userID queries)
	ListTodosByUser(ctx context.Context, user *models.User) ([]TodoDTO, error)
	ListTodosByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]TodoDTO, error)
	UpsertTodoByUser(ctx context.Context, user *models.User, input TodoInput) (TodoDTO, error)
	DeleteTodoByUser(ctx context.Context, user *models.User, todoID string) error
}

type cloudTodoService struct {
	todos repositories.CloudTodoRepository
}

func NewCloudTodoService(repo repositories.CloudTodoRepository) CloudTodoService {
	return &cloudTodoService{todos: repo}
}

func (s *cloudTodoService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudTodoDTO, error) {
	records, err := s.todos.ListSince(ctx, tenant.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]CloudTodoDTO, 0, len(records))
	for i := range records {
		dto := makeTodoSyncDTO(&records[i])
		dtos = append(dtos, dto)
	}
	return dtos, nil
}

func (s *cloudTodoService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudTodoUpsert) (CloudTodoSyncResult, error) {
	return s.push(ctx, tenant.ID, user, inputs, func(id string) (*models.CloudTodo, error) {
		return s.todos.FindByTodoID(ctx, tenant.ID, id)
	})
}

// PushByUser only reads and writes to-dos of this user, as the pull does.
func (s *cloudTodoService) PushByUser(ctx context.Context, user *models.User, inputs []CloudTodoUpsert) (CloudTodoSyncResult, error) {
	return s.push(ctx, user.TenantID, user, inputs, func(id string) (*models.CloudTodo, error) {
		return s.todos.FindByUserIDAndTodoID(ctx, user.ID, id)
	})
}

func (s *cloudTodoService) push(ctx context.Context, tenantID uint, user *models.User, inputs []CloudTodoUpsert, find func(id string) (*models.CloudTodo, error)) (CloudTodoSyncResult, error) {
	result := CloudTodoSyncResult{}

	for _, input := range inputs {
		if strings.TrimSpace(input.ID) == "" {
			continue
		}

		// The database keeps milliseconds.
		input.UpdatedAt = input.UpdatedAt.UTC().Truncate(time.Millisecond)

		payload := todoPayloadFromMap(input.Payload)
		payloadJSON := encodeTodoPayload(payload)

		existing, err := find(input.ID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		if existing == nil || errors.Is(err, gorm.ErrRecordNotFound) {
			if !input.Deleted && payload.Title == "" {
				// Ignore empty payloads for new records when not a delete operation.
				continue
			}

			record := &models.CloudTodo{
				TenantID:      tenantID,
				UserID:        user.ID,
				TodoID:        input.ID,
				Title:         payload.Title,
				Completed:     payload.Completed,
				ContactIDs:    encodeStringSlice(payload.ContactIDs),
				DueDate:       cloneTimePtr(payload.DueDate),
				DataUpdatedAt: input.UpdatedAt,
				Version:       maxUint(input.Version, 1),
				Source:        "client",
				IsDeleted:     input.Deleted,
				LegacyPayload: payloadJSON,
				// Auto-execution fields
				AutoExecute:     payload.AutoExecute,
				ExecutionConfig: encodeAnyToJSON(payload.ExecutionConfig),
				Executed:        payload.Executed,
				ExecutedAt:      cloneTimePtr(payload.ExecutedAt),
				ExecutionError:  payload.ExecutionError,
				// Message link field
				MessageID: payload.MessageID,
			}
			if err := s.todos.Create(ctx, record); err != nil {
				if repositories.IsDuplicateKey(err) {
					// The ID belongs to a to-do of another user. It is not answered, and the other to-dos go on.
					continue
				}
				return result, err
			}
			result.Synced = append(result.Synced, makeTodoSyncDTO(record))
			continue
		}

		// The device sent this before and did not get the answer, or it asks whether the cloud still has it.
		if input.Version == existing.Version && input.Deleted == existing.IsDeleted && input.UpdatedAt.Equal(existing.DataUpdatedAt) {
			result.Synced = append(result.Synced, makeTodoSyncDTO(existing))
			continue
		}

		// Two devices can reach the same version with different edits.
		if input.Version <= existing.Version {
			result.Conflicts = append(result.Conflicts, makeTodoSyncDTO(existing))
			continue
		}

		// Only an edit after the deletion brings a to-do back.
		if existing.IsDeleted && !input.Deleted && !input.UpdatedAt.After(existing.DataUpdatedAt) {
			result.Conflicts = append(result.Conflicts, makeTodoSyncDTO(existing))
			continue
		}

		applyTodoPayload(existing, input.Payload, payload)
		existing.DataUpdatedAt = input.UpdatedAt
		existing.Version = maxUint(input.Version, existing.Version)
		existing.Source = "client"
		existing.IsDeleted = input.Deleted
		if err := s.todos.Update(ctx, existing); err != nil {
			return result, err
		}
		result.Synced = append(result.Synced, makeTodoSyncDTO(existing))
	}

	return result, nil
}

// applyTodoPayload writes the pushed fields. Older clients do not send all of them, and a missing field keeps its value.
func applyTodoPayload(record *models.CloudTodo, sent map[string]any, payload todoPayload) {
	has := func(key string) bool {
		_, ok := sent[key]
		return ok
	}
	wasCompleted := record.Completed
	if payload.Title != "" {
		record.Title = payload.Title
	}
	if has("completed") {
		record.Completed = payload.Completed
	}
	if has("contactIds") {
		record.ContactIDs = encodeStringSlice(payload.ContactIDs)
	}
	if has("dueDate") {
		record.DueDate = cloneTimePtr(payload.DueDate)
	}
	if has("autoExecute") {
		record.AutoExecute = payload.AutoExecute
	}
	if has("executionConfig") {
		record.ExecutionConfig = encodeAnyToJSON(payload.ExecutionConfig)
	}
	// An executed to-do stays executed. A device that has not seen the execution must not make it due again
	// or remove its completion.
	if payload.Executed || !record.Executed {
		record.Executed = payload.Executed
		if has("executedAt") {
			record.ExecutedAt = cloneTimePtr(payload.ExecutedAt)
		}
		if has("executionError") {
			record.ExecutionError = payload.ExecutionError
		}
	} else {
		record.Completed = record.Completed || wasCompleted
	}
	if has("messageId") {
		record.MessageID = payload.MessageID
	}
	record.LegacyPayload = encodeTodoPayload(todoPayloadFromRecord(record))
}

func (s *cloudTodoService) ListTodos(ctx context.Context, tenant *models.Tenant) ([]TodoDTO, error) {
	records, err := s.todos.ListAll(ctx, tenant.ID)
	if err != nil {
		return nil, err
	}

	todos := make([]TodoDTO, 0, len(records))
	for i := range records {
		dto := makeTodoDTO(&records[i])
		if dto.Deleted {
			continue
		}
		todos = append(todos, dto)
	}
	return todos, nil
}

func (s *cloudTodoService) UpsertTodo(ctx context.Context, tenant *models.Tenant, user *models.User, input TodoInput) (TodoDTO, error) {
	title := strings.TrimSpace(input.Title)
	if title == "" {
		return TodoDTO{}, ErrTodoInvalidInput
	}

	todoID := strings.TrimSpace(input.ID)
	if todoID == "" {
		//todoID = fmt.Sprintf("todo_%d", time.Now().UnixNano())
		//error
		return TodoDTO{}, ErrTodoMissingID
	}

	contacts := normalizeIDs(input.ContactIDs)

	payload := todoPayload{
		Title:      title,
		Completed:  input.Completed,
		ContactIDs: contacts,
		DueDate:    cloneTimePtr(input.DueDate),
		// Auto-execution fields
		AutoExecute:     input.AutoExecute,
		ExecutionConfig: input.ExecutionConfig,
		Executed:        input.Executed,
		ExecutedAt:      cloneTimePtr(input.ExecutedAt),
		ExecutionError:  input.ExecutionError,
		// Message link field
		MessageID: input.MessageID,
	}
	payloadJSON := encodeTodoPayload(payload)

	existing, findErr := s.todos.FindByTodoID(ctx, tenant.ID, todoID)
	if findErr != nil && !errors.Is(findErr, gorm.ErrRecordNotFound) {
		return TodoDTO{}, findErr
	}

	now := time.Now().UTC()

	if existing == nil || errors.Is(findErr, gorm.ErrRecordNotFound) {
		record := &models.CloudTodo{
			TenantID:      tenant.ID,
			UserID:        user.ID,
			TodoID:        todoID,
			Title:         payload.Title,
			Completed:     payload.Completed,
			ContactIDs:    encodeStringSlice(payload.ContactIDs),
			DueDate:       cloneTimePtr(payload.DueDate),
			DataUpdatedAt: now,
			Version:       1,
			Source:        "admin",
			IsDeleted:     false,
			LegacyPayload: payloadJSON,
			// Auto-execution fields
			AutoExecute:     payload.AutoExecute,
			ExecutionConfig: encodeAnyToJSON(payload.ExecutionConfig),
			Executed:        payload.Executed,
			ExecutedAt:      cloneTimePtr(payload.ExecutedAt),
			ExecutionError:  payload.ExecutionError,
			// Message link field
			MessageID: payload.MessageID,
		}
		if err := s.todos.Create(ctx, record); err != nil {
			return TodoDTO{}, err
		}
		return makeTodoDTO(record), nil
	}

	existing.Title = payload.Title
	existing.Completed = payload.Completed
	existing.ContactIDs = encodeStringSlice(payload.ContactIDs)
	existing.DueDate = cloneTimePtr(payload.DueDate)
	existing.LegacyPayload = payloadJSON
	existing.DataUpdatedAt = now
	existing.Version = maxUint(existing.Version+1, 1)
	existing.Source = "admin"
	existing.IsDeleted = false
	// Update auto-execution fields
	existing.AutoExecute = payload.AutoExecute
	existing.ExecutionConfig = encodeAnyToJSON(payload.ExecutionConfig)
	existing.Executed = payload.Executed
	existing.ExecutedAt = cloneTimePtr(payload.ExecutedAt)
	existing.ExecutionError = payload.ExecutionError
	// Update message link field
	existing.MessageID = payload.MessageID

	if err := s.todos.Update(ctx, existing); err != nil {
		return TodoDTO{}, err
	}

	return makeTodoDTO(existing), nil
}

func (s *cloudTodoService) DeleteTodo(ctx context.Context, tenant *models.Tenant, user *models.User, todoID string) error {
	if strings.TrimSpace(todoID) == "" {
		return ErrTodoMissingID
	}

	existing, err := s.todos.FindByTodoID(ctx, tenant.ID, todoID)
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

	return s.todos.Update(ctx, existing)
}

func makeTodoSyncDTO(record *models.CloudTodo) CloudTodoDTO {
	payload := todoPayloadFromRecord(record)
	return CloudTodoDTO{
		ID:        record.TodoID,
		Payload:   todoPayloadToMap(payload),
		UpdatedAt: record.DataUpdatedAt,
		Version:   record.Version,
		Deleted:   record.IsDeleted,
		Source:    record.Source,
	}
}

func makeTodoDTO(record *models.CloudTodo) TodoDTO {
	payload := todoPayloadFromRecord(record)
	return TodoDTO{
		ID:         record.TodoID,
		Title:      payload.Title,
		Completed:  payload.Completed,
		ContactIDs: payload.ContactIDs,
		DueDate:    cloneTimePtr(payload.DueDate),
		UpdatedAt:  record.DataUpdatedAt,
		Version:    record.Version,
		Source:     record.Source,
		Deleted:    record.IsDeleted,
		// Auto-execution fields
		AutoExecute:     record.AutoExecute,
		ExecutionConfig: record.ExecutionConfig,
		Executed:        record.Executed,
		ExecutedAt:      cloneTimePtr(record.ExecutedAt),
		ExecutionError:  record.ExecutionError,
		// Message link field
		MessageID: record.MessageID,
	}
}

type todoPayload struct {
	Title      string
	Completed  bool
	ContactIDs []string
	DueDate    *time.Time
	// Auto-execution fields
	AutoExecute     bool       `json:"autoExecute"`
	ExecutionConfig any        `json:"executionConfig"`
	Executed        bool       `json:"executed"`
	ExecutedAt      *time.Time `json:"executedAt"`
	ExecutionError  string     `json:"executionError"`
	// Message link field
	MessageID string `json:"messageId"`
}

func todoPayloadFromMap(data map[string]any) todoPayload {
	payload := todoPayload{}
	if data == nil {
		return payload
	}

	if title, ok := data["title"]; ok {
		payload.Title = toTrimmedString(title)
	}
	if completed, ok := data["completed"]; ok {
		payload.Completed = toBool(completed, false)
	}
	if contacts, ok := data["contactIds"]; ok {
		payload.ContactIDs = normalizeIDs(stringSliceFromAny(contacts))
	}
	if due, ok := data["dueDate"]; ok {
		payload.DueDate = parseTimePointer(due)
	}
	if autoExecute, ok := data["autoExecute"]; ok {
		payload.AutoExecute = toBool(autoExecute, false)
	}
	if executionConfig, ok := data["executionConfig"]; ok {
		payload.ExecutionConfig = executionConfig
	}
	if executed, ok := data["executed"]; ok {
		payload.Executed = toBool(executed, false)
	}
	if executedAt, ok := data["executedAt"]; ok {
		payload.ExecutedAt = parseTimePointer(executedAt)
	}
	if executionError, ok := data["executionError"]; ok {
		payload.ExecutionError = toString(executionError)
	}
	if messageID, ok := data["messageId"]; ok {
		payload.MessageID = toString(messageID)
	}

	return payload
}

func todoPayloadFromRecord(record *models.CloudTodo) todoPayload {
	payload := todoPayload{
		Title:      strings.TrimSpace(record.Title),
		Completed:  record.Completed,
		ContactIDs: decodeStringSlice(record.ContactIDs),
		DueDate:    cloneTimePtr(record.DueDate),
		// Auto-execution fields from record
		AutoExecute:     record.AutoExecute,
		ExecutionConfig: record.ExecutionConfig,
		Executed:        record.Executed,
		ExecutedAt:      cloneTimePtr(record.ExecutedAt),
		ExecutionError:  record.ExecutionError,
		// Message link field from record
		MessageID: record.MessageID,
	}

	if payload.Title != "" || len(payload.ContactIDs) > 0 || payload.DueDate != nil {
		return payload
	}

	legacy := decodeTodoPayload(record.LegacyPayload)
	if payload.Title == "" {
		payload.Title = legacy.Title
	}
	if len(payload.ContactIDs) == 0 {
		payload.ContactIDs = legacy.ContactIDs
	}
	if payload.DueDate == nil {
		payload.DueDate = cloneTimePtr(legacy.DueDate)
	}
	if !record.Completed {
		payload.Completed = legacy.Completed
	}
	return payload
}

func todoPayloadToMap(payload todoPayload) map[string]any {
	result := map[string]any{
		"title":     payload.Title,
		"completed": payload.Completed,
		"contactIds": func(ids []string) []string {
			if len(ids) == 0 {
				return []string{}
			}
			clone := make([]string, len(ids))
			copy(clone, ids)
			return clone
		}(payload.ContactIDs),
		"autoExecute":     payload.AutoExecute,
		"executionConfig": payload.ExecutionConfig,
		"executed":        payload.Executed,
		"executedAt": func() *string {
			if payload.ExecutedAt == nil {
				return nil
			}
			formatted := payload.ExecutedAt.UTC().Format(time.RFC3339Nano)
			return &formatted
		}(),
		"executionError": payload.ExecutionError,
		"messageId":      payload.MessageID,
	}
	if payload.DueDate != nil {
		result["dueDate"] = payload.DueDate.UTC().Format(time.RFC3339Nano)
	} else {
		result["dueDate"] = nil
	}
	return result
}

func encodeTodoPayload(payload todoPayload) datatypes.JSON {
	data, err := json.Marshal(todoPayloadToMap(payload))
	if err != nil {
		return nil
	}
	return datatypes.JSON(data)
}

func decodeTodoPayload(raw []byte) todoPayload {
	if len(raw) == 0 {
		return todoPayload{}
	}

	payload := struct {
		Title      string   `json:"title"`
		Completed  bool     `json:"completed"`
		ContactIDs []string `json:"contactIds"`
		DueDate    *string  `json:"dueDate"`
	}{}

	if err := json.Unmarshal(raw, &payload); err != nil {
		return todoPayload{}
	}

	result := todoPayload{
		Title:      strings.TrimSpace(payload.Title),
		Completed:  payload.Completed,
		ContactIDs: normalizeIDs(payload.ContactIDs),
	}

	if payload.DueDate != nil {
		if ts, err := parseTime(*payload.DueDate); err == nil {
			result.DueDate = &ts
		}
	}

	return result
}

func encodeStringSlice(values []string) datatypes.JSON {
	if len(values) == 0 {
		return datatypes.JSON("[]")
	}
	data, err := json.Marshal(values)
	if err != nil {
		return datatypes.JSON("[]")
	}
	return datatypes.JSON(data)
}

func encodeAnyToJSON(value any) datatypes.JSON {
	if value == nil {
		return nil
	}
	data, err := json.Marshal(value)
	if err != nil {
		return nil
	}
	return datatypes.JSON(data)
}

func stringSliceFromAny(value any) []string {
	switch v := value.(type) {
	case []string:
		clone := make([]string, len(v))
		copy(clone, v)
		return clone
	case []any:
		result := make([]string, 0, len(v))
		for _, item := range v {
			if str, ok := item.(string); ok {
				trimmed := strings.TrimSpace(str)
				if trimmed != "" {
					result = append(result, trimmed)
				}
			}
		}
		return result
	case datatypes.JSON:
		if len(v) == 0 {
			return []string{}
		}
		var values []string
		if err := json.Unmarshal(v, &values); err != nil {
			return []string{}
		}
		return normalizeIDs(values)
	default:
		if value == nil {
			return []string{}
		}
	}
	if str, ok := value.(string); ok {
		trimmed := strings.TrimSpace(str)
		if trimmed == "" {
			return []string{}
		}
		return []string{trimmed}
	}
	return []string{}
}

func parseTimePointer(value any) *time.Time {
	switch v := value.(type) {
	case string:
		if strings.TrimSpace(v) == "" {
			return nil
		}
		if ts, err := time.Parse(time.RFC3339Nano, v); err == nil {
			t := ts.UTC()
			return &t
		}
		if ts, err := time.Parse(time.RFC3339, v); err == nil {
			t := ts.UTC()
			return &t
		}
	case *time.Time:
		if v == nil {
			return nil
		}
		clone := v.UTC()
		return &clone
	case time.Time:
		t := v.UTC()
		return &t
	}
	return nil
}

func cloneTimePtr(value *time.Time) *time.Time {
	if value == nil {
		return nil
	}
	cloned := value.UTC()
	return &cloned
}

func parseTime(value string) (time.Time, error) {
	if ts, err := time.Parse(time.RFC3339Nano, value); err == nil {
		return ts.UTC(), nil
	}
	return time.Parse(time.RFC3339, value)
}

func normalizeIDs(ids []string) []string {
	normalized := make([]string, 0, len(ids))
	for _, id := range ids {
		if trimmed := strings.TrimSpace(id); trimmed != "" {
			normalized = append(normalized, trimmed)
		}
	}
	return normalized
}

func toString(value any) string {
	switch v := value.(type) {
	case string:
		return v
	case []byte:
		return string(v)
	}
	if value == nil {
		return ""
	}
	return fmt.Sprint(value)
}

// User-based methods implementation

func (s *cloudTodoService) ListTodosByUser(ctx context.Context, user *models.User) ([]TodoDTO, error) {
	records, err := s.todos.ListByUserID(ctx, user.ID)
	if err != nil {
		return nil, err
	}

	dtos := make([]TodoDTO, 0, len(records))
	for i := range records {
		if !records[i].IsDeleted {
			dtos = append(dtos, makeTodoDTO(&records[i]))
		}
	}
	return dtos, nil
}

func (s *cloudTodoService) ListTodosByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]TodoDTO, error) {
	records, err := s.todos.ListByUserIDAndSince(ctx, user.ID, since)
	if err != nil {
		return nil, err
	}

	dtos := make([]TodoDTO, 0, len(records))
	for i := range records {
		dtos = append(dtos, makeTodoDTO(&records[i]))
	}
	return dtos, nil
}

func (s *cloudTodoService) UpsertTodoByUser(ctx context.Context, user *models.User, input TodoInput) (TodoDTO, error) {
	title := strings.TrimSpace(input.Title)
	if title == "" {
		return TodoDTO{}, ErrTodoInvalidInput
	}

	todoID := strings.TrimSpace(input.ID)
	if todoID == "" {
		//todoID = fmt.Sprintf("todo_%d", time.Now().UnixNano())
		//error
		return TodoDTO{}, ErrTodoMissingID
	}

	contacts := normalizeIDs(input.ContactIDs)

	payload := todoPayload{
		Title:      title,
		Completed:  input.Completed,
		ContactIDs: contacts,
		DueDate:    cloneTimePtr(input.DueDate),
		// Auto-execution fields
		AutoExecute:     input.AutoExecute,
		ExecutionConfig: input.ExecutionConfig,
		Executed:        input.Executed,
		ExecutedAt:      cloneTimePtr(input.ExecutedAt),
		ExecutionError:  input.ExecutionError,
		// Message link field
		MessageID: input.MessageID,
	}
	payloadJSON := encodeTodoPayload(payload)

	existing, findErr := s.todos.FindByUserIDAndTodoID(ctx, user.ID, todoID)
	if findErr != nil && !errors.Is(findErr, gorm.ErrRecordNotFound) {
		return TodoDTO{}, findErr
	}

	// The database keeps milliseconds. The device must get the same time that later answers have.
	now := time.Now().UTC().Truncate(time.Millisecond)

	if existing == nil || errors.Is(findErr, gorm.ErrRecordNotFound) {
		record := &models.CloudTodo{
			TenantID:      user.TenantID,
			UserID:        user.ID,
			TodoID:        todoID,
			Title:         payload.Title,
			Completed:     payload.Completed,
			ContactIDs:    encodeStringSlice(payload.ContactIDs),
			DueDate:       cloneTimePtr(payload.DueDate),
			DataUpdatedAt: now,
			Version:       1,
			Source:        "extension",
			IsDeleted:     false,
			LegacyPayload: payloadJSON,
			// Auto-execution fields
			AutoExecute:     payload.AutoExecute,
			ExecutionConfig: encodeAnyToJSON(payload.ExecutionConfig),
			Executed:        payload.Executed,
			ExecutedAt:      cloneTimePtr(payload.ExecutedAt),
			ExecutionError:  payload.ExecutionError,
			// Message link field
			MessageID: payload.MessageID,
		}
		if err := s.todos.Create(ctx, record); err != nil {
			return TodoDTO{}, err
		}
		return makeTodoDTO(record), nil
	}

	// The request has no time of the edit, and it can be older than the deletion. The next sync of the device decides.
	if existing.IsDeleted {
		return makeTodoDTO(existing), nil
	}

	existing.Title = payload.Title
	// As in applyTodoPayload: an edit from a device that has not seen the execution undoes neither it nor its completion.
	unseen := existing.Executed && !payload.Executed
	existing.Completed = payload.Completed || (unseen && existing.Completed)
	existing.ContactIDs = encodeStringSlice(payload.ContactIDs)
	existing.DueDate = cloneTimePtr(payload.DueDate)
	existing.DataUpdatedAt = now
	existing.Version = maxUint(existing.Version+1, input.Version)
	existing.Source = "extension"
	// Update auto-execution fields
	existing.AutoExecute = payload.AutoExecute
	existing.ExecutionConfig = encodeAnyToJSON(payload.ExecutionConfig)
	if !unseen {
		existing.Executed = payload.Executed
		existing.ExecutedAt = cloneTimePtr(payload.ExecutedAt)
		existing.ExecutionError = payload.ExecutionError
	}
	// Update message link field
	existing.MessageID = payload.MessageID
	existing.LegacyPayload = encodeTodoPayload(todoPayloadFromRecord(existing))

	if err := s.todos.Update(ctx, existing); err != nil {
		return TodoDTO{}, err
	}

	return makeTodoDTO(existing), nil
}

func (s *cloudTodoService) DeleteTodoByUser(ctx context.Context, user *models.User, todoID string) error {
	if strings.TrimSpace(todoID) == "" {
		return ErrTodoMissingID
	}

	existing, err := s.todos.FindByUserIDAndTodoID(ctx, user.ID, todoID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		return err
	}
	if existing.IsDeleted {
		return nil
	}

	existing.IsDeleted = true
	existing.Source = "extension"
	existing.DataUpdatedAt = time.Now().UTC().Truncate(time.Millisecond)
	existing.Version = maxUint(existing.Version+1, 1)

	return s.todos.Update(ctx, existing)
}
