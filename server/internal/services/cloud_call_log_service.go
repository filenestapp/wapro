package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"gorm.io/datatypes"
	"gorm.io/gorm"
)

// Errors
var ErrCallLogNotFound = errors.New("call log not found")

type CloudCallLogDTO struct {
	ID        string         `json:"id"`
	Payload   map[string]any `json:"payload"`
	UpdatedAt time.Time      `json:"updatedAt"`
	Version   uint           `json:"version"`
	Deleted   bool           `json:"deleted"`
	Source    string         `json:"source"`
}

type CloudCallLogUpsert struct {
	ID        string         `json:"id"`
	Payload   map[string]any `json:"payload"`
	UpdatedAt time.Time      `json:"updatedAt"`
	Version   uint           `json:"version"`
	Deleted   bool           `json:"deleted"`
}

type CloudCallLogSyncResult struct {
	Synced    []CloudCallLogDTO `json:"synced"`
	Conflicts []CloudCallLogDTO `json:"conflicts"`
}

type CallLogDTO struct {
	ID                string         `json:"id"`
	Remote            string         `json:"remote"`
	From              string         `json:"from"`
	To                string         `json:"to"`
	FromMe            bool           `json:"fromMe"`
	Type              string         `json:"type"`
	Timestamp         time.Time      `json:"timestamp"`
	CallOutcome       string         `json:"callOutcome"`
	IsVideoCall       bool           `json:"isVideoCall"`
	CallDuration      int            `json:"callDuration"`
	CallCreator       string         `json:"callCreator"`
	CallParticipants  datatypes.JSON `json:"callParticipants"`
	ViewMode          string         `json:"viewMode"`
	MessageRangeIndex string         `json:"messageRangeIndex"`
	RowID             int64          `json:"rowId"`
	IsMdHistoryMsg    bool           `json:"isMdHistoryMsg"`
	IsCallLink        bool           `json:"isCallLink"`
	Star              bool           `json:"star"`
	EphemeralDuration int            `json:"ephemeralDuration"`
	Version           uint           `json:"version"`
	Source            string         `json:"source"`
	Deleted           bool           `json:"deleted"`
	UpdatedAt         time.Time      `json:"updatedAt"`
}

type CallLogInput struct {
	ID          string `json:"id"`
	PhoneNumber string `json:"phoneNumber"`
	Name        string `json:"name"`
	Duration    int    `json:"duration"`
	Type        string `json:"type"`    // incoming, outgoing, missed
	Outcome     string `json:"outcome"` // answered, missed, rejected
	Timestamp   string `json:"timestamp"`
	Notes       string `json:"notes"`
	ContactName string `json:"contactName"`
}

type CloudCallLogService interface {
	// Sync methods
	Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudCallLogDTO, error)
	Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudCallLogUpsert) (CloudCallLogSyncResult, error)
	ListByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]CloudCallLogDTO, error)

	// CRUD methods for tenant-scoped operations
	ListCallLogs(ctx context.Context, tenant *models.Tenant) ([]CallLogDTO, error)
	GetCallLog(ctx context.Context, tenant *models.Tenant, callID string) (*CallLogDTO, error)
	UpsertCallLog(ctx context.Context, tenant *models.Tenant, user *models.User, input CallLogInput) (*CallLogDTO, error)
	DeleteCallLog(ctx context.Context, tenant *models.Tenant, user *models.User, callID string) error

	// CRUD methods for user-scoped operations
	ListCallLogsByUser(ctx context.Context, user *models.User, page, pageSize int, search, callType, outcome string) ([]CallLogDTO, error)
	GetCallLogByUser(ctx context.Context, user *models.User, callID string) (*CallLogDTO, error)
	ListByUser(ctx context.Context, user *models.User, page, limit int) ([]CallLogDTO, int64, error)
	ListByUserAndDateRange(ctx context.Context, user *models.User, startTimestamp, endTimestamp int64) ([]CallLogDTO, error)
}

type cloudCallLogService struct {
	logs repositories.CloudCallLogRepository
}

func NewCloudCallLogService(repo repositories.CloudCallLogRepository) CloudCallLogService {
	return &cloudCallLogService{logs: repo}
}

func (s *cloudCallLogService) Pull(ctx context.Context, tenant *models.Tenant, since time.Time) ([]CloudCallLogDTO, error) {
	records, err := s.logs.ListSince(ctx, tenant.ID, since)
	if err != nil {
		return nil, err
	}
	return s.mapSyncDTOs(records), nil
}

func (s *cloudCallLogService) Push(ctx context.Context, tenant *models.Tenant, user *models.User, inputs []CloudCallLogUpsert) (CloudCallLogSyncResult, error) {
	result := CloudCallLogSyncResult{}

	for _, input := range inputs {
		if strings.TrimSpace(input.ID) == "" {
			continue
		}

		payload := callLogPayloadFromMap(input.Payload)

		existing, err := s.logs.FindByCallID(ctx, tenant.ID, input.ID)
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return result, err
		}

		if existing == nil || errors.Is(err, gorm.ErrRecordNotFound) {
			if input.Deleted {
				continue
			}
			record := s.createRecordFromPayload(tenant.ID, user.ID, input.ID, payload, input.UpdatedAt, input.Version, input.Deleted)
			applyCallLogSearchFields(record, user)
			if err := s.logs.Create(ctx, record); err != nil {
				return result, err
			}
			result.Synced = append(result.Synced, makeCallLogSyncDTO(record))
			continue
		}

		if input.Version == existing.Version {
			continue
		}

		if input.Version < existing.Version {
			result.Conflicts = append(result.Conflicts, makeCallLogSyncDTO(existing))
			continue
		}

		applyCallLogPayload(existing, payload)
		applyCallLogSearchFields(existing, user)
		existing.DataUpdatedAt = input.UpdatedAt
		existing.Version = maxUint(input.Version, existing.Version)
		existing.IsDeleted = input.Deleted
		existing.Source = "client"

		if err := s.logs.Update(ctx, existing); err != nil {
			return result, err
		}
		result.Synced = append(result.Synced, makeCallLogSyncDTO(existing))
	}

	return result, nil
}

func (s *cloudCallLogService) ListByUserAndSince(ctx context.Context, user *models.User, since time.Time) ([]CloudCallLogDTO, error) {
	records, err := s.logs.ListByUserIDAndSince(ctx, user.ID, since)
	if err != nil {
		return nil, err
	}
	return s.mapSyncDTOs(records), nil
}

func (s *cloudCallLogService) ListByUser(ctx context.Context, user *models.User, page, limit int) ([]CallLogDTO, int64, error) {
	offset := (page - 1) * limit
	records, total, err := s.logs.ListByUserID(ctx, user.ID, limit, offset)
	if err != nil {
		return nil, 0, err
	}

	resp := make([]CallLogDTO, 0, len(records))
	for i := range records {
		resp = append(resp, makeCallLogDTO(&records[i]))
	}
	return resp, total, nil
}

func (s *cloudCallLogService) ListByUserAndDateRange(ctx context.Context, user *models.User, startTimestamp, endTimestamp int64) ([]CallLogDTO, error) {
	records, err := s.logs.ListByUserIDAndTimestampRange(ctx, user.ID, startTimestamp, endTimestamp)
	if err != nil {
		return nil, err
	}
	resp := make([]CallLogDTO, 0, len(records))
	for i := range records {
		resp = append(resp, makeCallLogDTO(&records[i]))
	}
	return resp, nil
}

func (s *cloudCallLogService) mapSyncDTOs(records []models.CloudCallLog) []CloudCallLogDTO {
	dtos := make([]CloudCallLogDTO, 0, len(records))
	for i := range records {
		dtos = append(dtos, makeCallLogSyncDTO(&records[i]))
	}
	return dtos
}

func makeCallLogSyncDTO(record *models.CloudCallLog) CloudCallLogDTO {
	payload := map[string]any{
		"remote":            record.Remote,
		"from":              record.From,
		"to":                record.To,
		"fromMe":            record.FromMe,
		"type":              record.Type,
		"t":                 record.Timestamp.Unix(),
		"callOutcome":       record.CallOutcome,
		"isVideoCall":       record.IsVideoCall,
		"callDuration":      record.CallDuration,
		"callCreator":       record.CallCreator,
		"callParticipants":  decodeJSON(record.CallParticipants),
		"viewMode":          record.ViewMode,
		"messageRangeIndex": record.MessageRangeIndex,
		"rowId":             record.RowID,
		"isMdHistoryMsg":    record.IsMdHistoryMsg,
		"isCallLink":        record.IsCallLink,
		"star":              record.Star,
		"ephemeralDuration": record.EphemeralDuration,
	}

	return CloudCallLogDTO{
		ID:        record.CallID,
		Payload:   payload,
		UpdatedAt: record.DataUpdatedAt,
		Version:   record.Version,
		Deleted:   record.IsDeleted,
		Source:    record.Source,
	}
}

func makeCallLogDTO(record *models.CloudCallLog) CallLogDTO {
	return CallLogDTO{
		ID:                record.CallID,
		Remote:            record.Remote,
		From:              record.From,
		To:                record.To,
		FromMe:            record.FromMe,
		Type:              record.Type,
		Timestamp:         record.Timestamp,
		CallOutcome:       record.CallOutcome,
		IsVideoCall:       record.IsVideoCall,
		CallDuration:      record.CallDuration,
		CallCreator:       record.CallCreator,
		CallParticipants:  record.CallParticipants,
		ViewMode:          record.ViewMode,
		MessageRangeIndex: record.MessageRangeIndex,
		RowID:             record.RowID,
		IsMdHistoryMsg:    record.IsMdHistoryMsg,
		IsCallLink:        record.IsCallLink,
		Star:              record.Star,
		EphemeralDuration: record.EphemeralDuration,
		Version:           record.Version,
		Source:            record.Source,
		Deleted:           record.IsDeleted,
		UpdatedAt:         record.DataUpdatedAt,
	}
}

func callLogPayloadFromMap(payload map[string]any) models.CloudCallLog {
	result := models.CloudCallLog{
		Remote:            getSerializedString(payload["remote"]),
		From:              getSerializedString(payload["from"]),
		To:                getSerializedString(payload["to"]),
		FromMe:            getBool(payload["fromMe"]),
		Type:              getString(payload["type"]),
		Timestamp:         parseTimestamp(payload["t"]),
		CallOutcome:       getString(payload["callOutcome"]),
		IsVideoCall:       getBool(payload["isVideoCall"]),
		CallDuration:      getInt(payload["callDuration"]), // 0 for missed calls
		CallCreator:       getSerializedString(payload["callCreator"]),
		CallParticipants:  encodeAnyJSON(payload["callParticipants"]),
		ViewMode:          getString(payload["viewMode"]),
		MessageRangeIndex: getString(payload["messageRangeIndex"]),
		RowID:             getInt64(payload["rowId"]),
		IsMdHistoryMsg:    getBool(payload["isMdHistoryMsg"]),
		IsCallLink:        getBool(payload["isCallLink"]),
		Star:              getBool(payload["star"]),
		EphemeralDuration: getInt(payload["ephemeralDuration"]),
	}
	return result
}

func applyCallLogPayload(record *models.CloudCallLog, payload models.CloudCallLog) {
	record.Remote = payload.Remote
	record.From = payload.From
	record.To = payload.To
	record.FromMe = payload.FromMe
	record.Type = payload.Type
	record.Timestamp = payload.Timestamp
	record.CallOutcome = payload.CallOutcome
	record.IsVideoCall = payload.IsVideoCall
	record.CallDuration = payload.CallDuration
	record.CallCreator = payload.CallCreator
	record.CallParticipants = payload.CallParticipants
	record.ViewMode = payload.ViewMode
	record.MessageRangeIndex = payload.MessageRangeIndex
	record.RowID = payload.RowID
	record.IsMdHistoryMsg = payload.IsMdHistoryMsg
	record.IsCallLink = payload.IsCallLink
	record.Star = payload.Star
	record.EphemeralDuration = payload.EphemeralDuration
}

func applyCallLogSearchFields(record *models.CloudCallLog, user *models.User) {
	if record == nil {
		return
	}

	selfPhone := normalizeCallLogPhone(userPhoneForCallLog(user))
	selfExternalID := ""
	if user != nil {
		selfExternalID = firstCallLogString(user.ExternalID, user.Phone)
	}
	remoteExternalID := firstCallLogString(record.Remote, record.CallCreator)
	remotePhone := normalizeCallLogRemotePhone(remoteExternalID)

	record.SelfPhone = selfPhone
	record.RemoteExternalID = remoteExternalID
	record.RemotePhone = remotePhone
	if record.FromMe {
		record.CallerExternalID = selfExternalID
		record.CallerPhone = selfPhone
		record.CalleeExternalID = remoteExternalID
		record.CalleePhone = remotePhone
		return
	}

	record.CallerExternalID = remoteExternalID
	record.CallerPhone = remotePhone
	record.CalleeExternalID = selfExternalID
	record.CalleePhone = selfPhone
}

func userPhoneForCallLog(user *models.User) string {
	if user == nil {
		return ""
	}
	return firstCallLogString(user.Phone, user.ExternalID)
}

func normalizeCallLogRemotePhone(identity string) string {
	identity = strings.TrimSpace(identity)
	if identity == "" {
		return ""
	}
	if strings.Contains(identity, "@") && !strings.HasSuffix(identity, "@c.us") && !strings.HasSuffix(identity, "@s.whatsapp.net") {
		return ""
	}
	return normalizeCallLogPhone(identity)
}

func normalizeCallLogPhone(value string) string {
	value = strings.TrimSpace(value)
	value = strings.TrimPrefix(value, "+")
	value = strings.TrimSuffix(value, "@c.us")
	value = strings.TrimSuffix(value, "@s.whatsapp.net")

	var digits strings.Builder
	for _, r := range value {
		if r >= '0' && r <= '9' {
			digits.WriteRune(r)
		}
	}
	return digits.String()
}

func firstCallLogString(values ...string) string {
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value != "" {
			return value
		}
	}
	return ""
}

func (s *cloudCallLogService) createRecordFromPayload(tenantID, userID uint, id string, payload models.CloudCallLog, updatedAt time.Time, version uint, deleted bool) *models.CloudCallLog {
	record := payload
	record.TenantID = tenantID
	record.UserID = userID
	record.CallID = id
	record.DataUpdatedAt = updatedAt
	record.Version = maxUint(version, 1)
	record.Source = "client"
	record.IsDeleted = deleted
	return &record
}

func decodeJSON(data datatypes.JSON) any {
	if len(data) == 0 {
		return []any{}
	}
	var v any
	_ = json.Unmarshal(data, &v)
	return v
}

func getString(v any) string {
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func getSerializedString(v any) string {
	if v == nil {
		return ""
	}

	// Handle nested WhatsApp object structure
	if obj, ok := v.(map[string]any); ok {
		if serialized, exists := obj["_serialized"]; exists {
			if s, ok := serialized.(string); ok {
				return s
			}
		}

		// Fallback: construct from user and server fields
		user := getString(obj["user"])
		server := getString(obj["server"])
		device := getString(obj["device"])

		if user != "" && server != "" {
			if device != "" {
				return fmt.Sprintf("%s:%s@%s", user, device, server)
			}
			return fmt.Sprintf("%s@%s", user, server)
		}
	}

	// Fallback to regular string conversion
	return getString(v)
}

func getBool(v any) bool {
	if v == nil {
		return false
	}
	if b, ok := v.(bool); ok {
		return b
	}
	return false
}

func getInt(v any) int {
	switch val := v.(type) {
	case int:
		return val
	case int64:
		return int(val)
	case float64:
		return int(val)
	default:
		return 0
	}
}

func getInt64(v any) int64 {
	switch val := v.(type) {
	case int64:
		return val
	case int:
		return int64(val)
	case float64:
		return int64(val)
	default:
		return 0
	}
}

func parseTimestamp(v any) time.Time {
	switch val := v.(type) {
	case int64:
		return time.Unix(val, 0)
	case int:
		return time.Unix(int64(val), 0)
	case float64:
		return time.Unix(int64(val), 0)
	case string:
		if t, err := time.Parse(time.RFC3339Nano, val); err == nil {
			return t
		}
	}
	return time.Now()
}

func encodeAnyJSON(v any) datatypes.JSON {
	if v == nil {
		return datatypes.JSON([]byte("[]"))
	}
	b, err := json.Marshal(v)
	if err != nil {
		return datatypes.JSON([]byte("[]"))
	}
	return datatypes.JSON(b)
}

// CRUD methods for tenant-scoped operations

func (s *cloudCallLogService) ListCallLogs(ctx context.Context, tenant *models.Tenant) ([]CallLogDTO, error) {
	records, err := s.logs.ListByTenantID(ctx, tenant.ID)
	if err != nil {
		return nil, err
	}

	resp := make([]CallLogDTO, 0, len(records))
	for i := range records {
		resp = append(resp, makeCallLogDTO(&records[i]))
	}
	return resp, nil
}

func (s *cloudCallLogService) GetCallLog(ctx context.Context, tenant *models.Tenant, callID string) (*CallLogDTO, error) {
	record, err := s.logs.FindByCallID(ctx, tenant.ID, callID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrCallLogNotFound
		}
		return nil, err
	}

	dto := makeCallLogDTO(record)
	return &dto, nil
}

func (s *cloudCallLogService) UpsertCallLog(ctx context.Context, tenant *models.Tenant, user *models.User, input CallLogInput) (*CallLogDTO, error) {
	// Convert CallLogInput to CloudCallLog model
	payload := s.callLogInputToPayload(input)

	existing, err := s.logs.FindByCallID(ctx, tenant.ID, input.ID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}

	if existing == nil || errors.Is(err, gorm.ErrRecordNotFound) {
		// Create new record
		record := s.createRecordFromInput(tenant, user, input.ID, payload)
		applyCallLogSearchFields(record, user)
		if err := s.logs.Create(ctx, record); err != nil {
			return nil, err
		}
		dto := makeCallLogDTO(record)
		return &dto, nil
	}

	// Update existing record
	applyCallLogPayload(existing, payload)
	applyCallLogSearchFields(existing, user)
	existing.DataUpdatedAt = time.Now()
	existing.Version++
	existing.Source = "client"

	if err := s.logs.Update(ctx, existing); err != nil {
		return nil, err
	}

	dto := makeCallLogDTO(existing)
	return &dto, nil
}

func (s *cloudCallLogService) DeleteCallLog(ctx context.Context, tenant *models.Tenant, user *models.User, callID string) error {
	var existing *models.CloudCallLog
	var err error
	if tenant != nil {
		existing, err = s.logs.FindByCallID(ctx, tenant.ID, callID)
	} else {
		existing, err = s.logs.FindByUserIDAndCallID(ctx, user.ID, callID)
	}
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrCallLogNotFound
		}
		return err
	}

	existing.IsDeleted = true
	existing.DataUpdatedAt = time.Now()
	existing.Version++
	existing.Source = "client"

	return s.logs.Update(ctx, existing)
}

// CRUD methods for user-scoped operations

func (s *cloudCallLogService) ListCallLogsByUser(ctx context.Context, user *models.User, page, pageSize int, search, callType, outcome string) ([]CallLogDTO, error) {
	offset := (page - 1) * pageSize

	// Use repository method that supports filtering
	records, err := s.logs.ListByUserIDWithFilters(ctx, user.ID, pageSize, offset, search, callType, outcome)
	if err != nil {
		return nil, err
	}

	resp := make([]CallLogDTO, 0, len(records))
	for i := range records {
		resp = append(resp, makeCallLogDTO(&records[i]))
	}
	return resp, nil
}

func (s *cloudCallLogService) GetCallLogByUser(ctx context.Context, user *models.User, callID string) (*CallLogDTO, error) {
	record, err := s.logs.FindByUserIDAndCallID(ctx, user.ID, callID)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrCallLogNotFound
		}
		return nil, err
	}

	dto := makeCallLogDTO(record)
	return &dto, nil
}

// Helper methods

func (s *cloudCallLogService) callLogInputToPayload(input CallLogInput) models.CloudCallLog {
	timestamp, _ := time.Parse(time.RFC3339Nano, input.Timestamp)
	if timestamp.IsZero() {
		timestamp = time.Now()
	}

	return models.CloudCallLog{
		Remote:       input.PhoneNumber,
		From:         input.PhoneNumber,
		CallOutcome:  input.Outcome,
		CallDuration: input.Duration,
		Type:         input.Type,
		Timestamp:    timestamp,
	}
}

func (s *cloudCallLogService) createRecordFromInput(tenant *models.Tenant, user *models.User, callID string, payload models.CloudCallLog) *models.CloudCallLog {
	record := payload
	record.TenantID = tenant.ID
	record.UserID = user.ID
	record.CallID = callID
	record.DataUpdatedAt = time.Now()
	record.Version = 1
	record.Source = "client"
	record.IsDeleted = false
	return &record
}
