package services

import (
	"context"
	"errors"
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/datatypes"
)

func TestMakeAdminCallLogContactResponseFallsBackToContactInfo(t *testing.T) {
	contact := models.CloudContact{
		BaseModel:         models.BaseModel{ID: 91},
		TenantID:          3,
		UserID:            309,
		ContactExternalID: "6580844907@c.us",
		ContactInfo:       datatypes.JSON([]byte(`{"displayName":"John Tan","phone":"6580844907","server":"c.us","profilePicThumb":"https://example.com/avatar.jpg"}`)),
		IsActive:          true,
	}

	response := makeAdminCallLogContactResponse(&contact)

	if response.ExternalID != "6580844907@c.us" {
		t.Fatalf("unexpected contact identity: %#v", response)
	}
	if response.DisplayName != "John Tan" {
		t.Fatalf("expected display name from contact_info, got %q", response.DisplayName)
	}
	if response.Phone != "6580844907" {
		t.Fatalf("expected phone from contact_info, got %q", response.Phone)
	}
}

func TestMakeAdminCallLogResponseWithContactsDerivesIncomingParticipantContactsFromRemote(t *testing.T) {
	log := models.CloudCallLog{
		TenantID: 3,
		UserID:   309,
		Remote:   "6580844907",
		From:     "6586424504@c.us",
		To:       "6580844907@c.us",
		FromMe:   false,
	}
	contacts := map[string]models.CloudContact{
		"3:309:6580844907": {
			BaseModel:         models.BaseModel{ID: 91},
			TenantID:          3,
			UserID:            309,
			ContactExternalID: "6580844907@c.us",
			Phone:             "6580844907",
			DisplayName:       "Customer",
		},
		"3:309:6586424504@c.us": {
			BaseModel:         models.BaseModel{ID: 92},
			TenantID:          3,
			UserID:            309,
			ContactExternalID: "6586424504@c.us",
			DisplayName:       "Agent",
		},
	}
	users := map[uint]models.User{
		309: {
			BaseModel:   models.BaseModel{ID: 309},
			ExternalID:  "6586424504@c.us",
			DisplayName: "Support Agent",
			Phone:       "6586424504",
		},
	}

	response := makeAdminCallLogResponseWithContacts(&log, contacts, users)

	if response.RemoteContact == nil || response.RemoteContact.DisplayName != "Support Agent" {
		t.Fatalf("expected remote contact, got %#v", response.RemoteContact)
	}
	if response.FromContact == nil || response.FromContact.DisplayName != "Customer" {
		t.Fatalf("expected from contact, got %#v", response.FromContact)
	}
}

func TestMakeAdminCallLogResponseWithContactsDerivesOutgoingParticipantContactsFromRemote(t *testing.T) {
	log := models.CloudCallLog{
		TenantID: 3,
		UserID:   309,
		Remote:   "6580844907@c.us",
		From:     "6586424504@c.us",
		To:       "6580844907@c.us",
		FromMe:   true,
	}
	contacts := map[string]models.CloudContact{
		"3:309:6580844907@c.us": {
			TenantID:          3,
			UserID:            309,
			ContactExternalID: "6580844907@c.us",
			Phone:             "6580844907",
			DisplayName:       "Customer",
		},
		"3:309:6586424504@c.us": {
			TenantID:          3,
			UserID:            309,
			ContactExternalID: "6586424504@c.us",
			DisplayName:       "Agent",
		},
	}
	users := map[uint]models.User{
		309: {
			BaseModel:   models.BaseModel{ID: 309},
			ExternalID:  "6586424504@c.us",
			DisplayName: "Support Agent",
			Phone:       "6586424504",
		},
	}

	response := makeAdminCallLogResponseWithContacts(&log, contacts, users)

	if response.RemoteContact == nil || response.RemoteContact.DisplayName != "Customer" {
		t.Fatalf("expected remote contact, got %#v", response.RemoteContact)
	}
	if response.FromContact == nil || response.FromContact.DisplayName != "Support Agent" {
		t.Fatalf("expected from contact to match caller, got %#v", response.FromContact)
	}
}

func TestAdminCallLogServiceListByParticipantsUsesCallerReceiverContactSemantics(t *testing.T) {
	repo := &adminCallLogServiceTestRepo{
		records: []models.CloudCallLog{
			{
				TenantID: 0,
				UserID:   395,
				Remote:   "263019636490321@lid",
				From:     "263019636490321@lid",
				To:       "6591376947:4@c.us",
				FromMe:   false,
			},
		},
		contacts: map[string]models.CloudContact{
			"0:395:263019636490321@lid": {
				BaseModel:         models.BaseModel{ID: 323478},
				TenantID:          0,
				UserID:            395,
				ContactExternalID: "263019636490321@lid",
				DisplayName:       "Eu Hong Hock",
				Phone:             "6593424397",
			},
		},
		users: map[uint]models.User{
			395: {
				BaseModel:   models.BaseModel{ID: 395},
				ExternalID:  "6591376947:4@c.us",
				DisplayName: "Current User",
				Phone:       "6591376947",
			},
		},
	}
	service := NewAdminCallLogService(repo)

	result, total, err := service.ListByParticipants(context.Background(), 1, 20, "263019636490321@lid", "6591376947:4@c.us", "", "", 0, 0)
	if err != nil {
		t.Fatalf("ListByParticipants returned error: %v", err)
	}
	if total != 1 || len(result) != 1 {
		t.Fatalf("unexpected list result: total=%d rows=%d", total, len(result))
	}
	row := result[0]
	if row.FromContact == nil || row.FromContact.ExternalID != "263019636490321@lid" {
		t.Fatalf("expected fromContact to be caller contact, got %#v", row.FromContact)
	}
	if row.RemoteContact == nil || row.RemoteContact.ExternalID != "6591376947:4@c.us" {
		t.Fatalf("expected remoteContact to be receiver user, got %#v", row.RemoteContact)
	}
	if !repo.findUsersCalled {
		t.Fatal("expected ListByParticipants to load users for self-side contact mapping")
	}
}

type adminCallLogServiceTestRepo struct {
	records         []models.CloudCallLog
	contacts        map[string]models.CloudContact
	users           map[uint]models.User
	findUsersCalled bool
}

func (r *adminCallLogServiceTestRepo) List(ctx context.Context, page, limit int, search, tenantID, userID string, startTimestamp, endTimestamp int64) ([]models.CloudCallLog, int64, error) {
	return r.records, int64(len(r.records)), nil
}

func (r *adminCallLogServiceTestRepo) ListByParticipants(ctx context.Context, page, limit int, from, to, tenantID, userID string, startTimestamp, endTimestamp int64) ([]models.CloudCallLog, int64, error) {
	return r.records, int64(len(r.records)), nil
}

func (r *adminCallLogServiceTestRepo) FindContactsForLogs(ctx context.Context, logs []models.CloudCallLog) (map[string]models.CloudContact, error) {
	if r.contacts == nil {
		return map[string]models.CloudContact{}, nil
	}
	return r.contacts, nil
}

func (r *adminCallLogServiceTestRepo) FindUsersForLogs(ctx context.Context, logs []models.CloudCallLog) (map[uint]models.User, error) {
	r.findUsersCalled = true
	if r.users == nil {
		return map[uint]models.User{}, nil
	}
	return r.users, nil
}

func (r *adminCallLogServiceTestRepo) Get(ctx context.Context, id string, tenantID *uint, userID uint) (*models.CloudCallLog, error) {
	if len(r.records) == 0 {
		return nil, errors.New("not found")
	}
	return &r.records[0], nil
}

func (r *adminCallLogServiceTestRepo) Delete(ctx context.Context, id string, tenantID, userID uint) error {
	return nil
}
