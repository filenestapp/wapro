package services

import (
	"context"
	"encoding/json"
	"errors"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type AdminCallLogService interface {
	List(ctx context.Context, page, limit int, search, tenantID, userID string, startTimestamp, endTimestamp int64) ([]AdminCallLogResponse, int64, error)
	ListByParticipants(ctx context.Context, page, limit int, from, to, tenantID, userID string, startTimestamp, endTimestamp int64) ([]AdminCallLogResponse, int64, error)
	Get(ctx context.Context, id string, tenantID *uint, userID uint) (*AdminCallLogResponse, error)
	Delete(ctx context.Context, id string, tenantID, userID uint) error
}

type adminCallLogService struct {
	repo repositories.AdminCallLogRepository
}

func NewAdminCallLogService(repo repositories.AdminCallLogRepository) AdminCallLogService {
	return &adminCallLogService{repo: repo}
}

func (s *adminCallLogService) List(ctx context.Context, page, limit int, search, tenantID, userID string, startTimestamp, endTimestamp int64) ([]AdminCallLogResponse, int64, error) {
	records, total, err := s.repo.List(ctx, page, limit, search, tenantID, userID, startTimestamp, endTimestamp)
	if err != nil {
		return nil, 0, err
	}
	contacts, err := s.repo.FindContactsForLogs(ctx, records)
	if err != nil {
		return nil, 0, err
	}
	users, err := s.repo.FindUsersForLogs(ctx, records)
	if err != nil {
		return nil, 0, err
	}
	resp := make([]AdminCallLogResponse, 0, len(records))
	for i := range records {
		resp = append(resp, makeAdminCallLogResponseWithContacts(&records[i], contacts, users))
	}
	return resp, total, nil
}

func (s *adminCallLogService) ListByParticipants(ctx context.Context, page, limit int, from, to, tenantID, userID string, startTimestamp, endTimestamp int64) ([]AdminCallLogResponse, int64, error) {
	records, total, err := s.repo.ListByParticipants(ctx, page, limit, from, to, tenantID, userID, startTimestamp, endTimestamp)
	if err != nil {
		return nil, 0, err
	}
	contacts, err := s.repo.FindContactsForLogs(ctx, records)
	if err != nil {
		return nil, 0, err
	}
	users, err := s.repo.FindUsersForLogs(ctx, records)
	if err != nil {
		return nil, 0, err
	}
	resp := make([]AdminCallLogResponse, 0, len(records))
	for i := range records {
		resp = append(resp, makeAdminCallLogResponseWithContacts(&records[i], contacts, users))
	}
	return resp, total, nil
}

func (s *adminCallLogService) Get(ctx context.Context, id string, tenantID *uint, userID uint) (*AdminCallLogResponse, error) {
	record, err := s.repo.Get(ctx, id, tenantID, userID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	contacts, err := s.repo.FindContactsForLogs(ctx, []models.CloudCallLog{*record})
	if err != nil {
		return nil, err
	}
	users, err := s.repo.FindUsersForLogs(ctx, []models.CloudCallLog{*record})
	if err != nil {
		return nil, err
	}
	resp := makeAdminCallLogResponse(record)
	applyAdminCallLogContacts(&resp, record, contacts, users)
	return &resp, nil
}

func (s *adminCallLogService) Delete(ctx context.Context, id string, tenantID, userID uint) error {
	return s.repo.Delete(ctx, id, tenantID, userID)
}

type AdminCallLogResponse struct {
	CallID            string                       `json:"callId"`
	TenantID          uint                         `json:"tenantId"`
	UserID            uint                         `json:"userId"`
	Remote            string                       `json:"remote"`
	From              string                       `json:"from"`
	To                string                       `json:"to"`
	FromMe            bool                         `json:"fromMe"`
	Type              string                       `json:"type"`
	Timestamp         string                       `json:"timestamp"`
	CallOutcome       string                       `json:"callOutcome"`
	IsVideoCall       bool                         `json:"isVideoCall"`
	CallDuration      int                          `json:"callDuration"`
	CallCreator       string                       `json:"callCreator"`
	ViewMode          string                       `json:"viewMode"`
	MessageRangeIndex string                       `json:"messageRangeIndex"`
	RowID             int64                        `json:"rowId"`
	IsMdHistoryMsg    bool                         `json:"isMdHistoryMsg"`
	IsCallLink        bool                         `json:"isCallLink"`
	Star              bool                         `json:"star"`
	EphemeralDuration int                          `json:"ephemeralDuration"`
	Version           uint                         `json:"version"`
	Source            string                       `json:"source"`
	IsDeleted         bool                         `json:"isDeleted"`
	CreatedAt         string                       `json:"createdAt"`
	UpdatedAt         string                       `json:"updatedAt"`
	RemoteContact     *AdminCallLogContactResponse `json:"remoteContact,omitempty"`
	FromContact       *AdminCallLogContactResponse `json:"fromContact,omitempty"`
}

type AdminCallLogContactResponse struct {
	ExternalID  string `json:"externalId"`
	DisplayName string `json:"displayName"`
	Phone       string `json:"phone"`
}

func makeAdminCallLogResponse(record *models.CloudCallLog) AdminCallLogResponse {
	return AdminCallLogResponse{
		CallID:            record.CallID,
		TenantID:          record.TenantID,
		UserID:            record.UserID,
		Remote:            record.Remote,
		From:              record.From,
		To:                record.To,
		FromMe:            record.FromMe,
		Type:              record.Type,
		Timestamp:         record.Timestamp.Format("2006-01-02 15:04:05"),
		CallOutcome:       record.CallOutcome,
		IsVideoCall:       record.IsVideoCall,
		CallDuration:      record.CallDuration,
		CallCreator:       record.CallCreator,
		ViewMode:          record.ViewMode,
		MessageRangeIndex: record.MessageRangeIndex,
		RowID:             record.RowID,
		IsMdHistoryMsg:    record.IsMdHistoryMsg,
		IsCallLink:        record.IsCallLink,
		Star:              record.Star,
		EphemeralDuration: record.EphemeralDuration,
		Version:           record.Version,
		Source:            record.Source,
		IsDeleted:         record.IsDeleted,
		CreatedAt:         record.CreatedAt.Format("2006-01-02 15:04:05"),
		UpdatedAt:         record.UpdatedAt.Format("2006-01-02 15:04:05"),
	}
}

func makeAdminCallLogResponseWithContacts(record *models.CloudCallLog, contacts map[string]models.CloudContact, users map[uint]models.User) AdminCallLogResponse {
	resp := makeAdminCallLogResponse(record)
	applyAdminCallLogContacts(&resp, record, contacts, users)
	return resp
}

func applyAdminCallLogContacts(resp *AdminCallLogResponse, record *models.CloudCallLog, contacts map[string]models.CloudContact, users map[uint]models.User) {
	remoteContact := lookupAdminCallLogContact(contacts, record, record.Remote)
	selfContact := lookupAdminCallLogUser(users, record.UserID)
	if record.FromMe {
		resp.FromContact = selfContact
		resp.RemoteContact = remoteContact
		return
	}
	resp.FromContact = remoteContact
	resp.RemoteContact = selfContact
}

func lookupAdminCallLogContact(contacts map[string]models.CloudContact, record *models.CloudCallLog, externalID string) *AdminCallLogContactResponse {
	if contacts == nil {
		return nil
	}
	key := repositories.AdminCallLogContactLookupKey(record.TenantID, record.UserID, externalID)
	contact, ok := contacts[key]
	if !ok {
		return nil
	}
	resp := makeAdminCallLogContactResponse(&contact)
	return &resp
}

func lookupAdminCallLogUser(users map[uint]models.User, userID uint) *AdminCallLogContactResponse {
	if users == nil {
		return nil
	}
	user, ok := users[userID]
	if !ok {
		return nil
	}
	resp := makeAdminCallLogUserResponse(&user)
	return &resp
}

func makeAdminCallLogContactResponse(contact *models.CloudContact) AdminCallLogContactResponse {
	resp := AdminCallLogContactResponse{
		ExternalID:  contact.ContactExternalID,
		DisplayName: contact.DisplayName,
		Phone:       contact.Phone,
	}
	if len(contact.ContactInfo) > 0 {
		var contactInfo map[string]any
		if err := json.Unmarshal(contact.ContactInfo, &contactInfo); err == nil {
			if resp.DisplayName == "" {
				resp.DisplayName = firstAdminCallLogContactString(contactInfo, "displayName", "formattedName", "name", "pushname", "notifyName", "verifiedName")
			}
			if resp.Phone == "" {
				resp.Phone = firstAdminCallLogContactString(contactInfo, "phone", "formattedPhone", "phoneNumber")
			}
		}
	}
	return resp
}

func makeAdminCallLogUserResponse(user *models.User) AdminCallLogContactResponse {
	return AdminCallLogContactResponse{
		ExternalID:  firstAdminCallLogNonEmptyString(user.ExternalID, user.Phone),
		DisplayName: firstAdminCallLogNonEmptyString(user.DisplayName, user.Email, user.Phone, user.ExternalID),
		Phone:       user.Phone,
	}
}

func firstAdminCallLogContactString(values map[string]any, keys ...string) string {
	for _, key := range keys {
		if value, ok := values[key].(string); ok && value != "" {
			return value
		}
	}
	return ""
}

func firstAdminCallLogNonEmptyString(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}
