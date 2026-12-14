package services

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/datatypes"
)

func TestCloudChatMessageDTOIncludesUserID(t *testing.T) {
	service := &cloudChatMessageService{}
	dto := service.modelToDTO(&models.CloudChatMessage{
		UserID:    42,
		MessageID: "msg-1",
		ChatID:    "6580844907@c.us",
	})

	if dto.UserID != 42 {
		t.Fatalf("expected dto userId 42, got %d", dto.UserID)
	}
}

func TestAppendPhoneChatMessageResultIncludesContactDetail(t *testing.T) {
	timestamp := time.Date(2026, 5, 13, 12, 0, 0, 0, time.Local).Unix()
	contactInfo, _ := json.Marshal(map[string]any{"displayName": "John Tan", "phone": "6580844907"})
	customData, _ := json.Marshal(map[string]any{"email": "john@example.com"})
	contact := models.CloudContact{
		BaseModel:         models.BaseModel{ID: 88},
		TenantID:          3,
		UserID:            309,
		ContactExternalID: "6580844907@c.us",
		DisplayName:       "John Tan",
		Phone:             "6580844907",
		Server:            "c.us",
		IsActive:          true,
		ContactInfo:       datatypes.JSON(contactInfo),
		CustomData:        datatypes.JSON(customData),
	}
	message := &models.CloudChatMessage{
		UserID:    309,
		ChatID:    "6580844907@c.us",
		MessageID: "msg-1",
		Timestamp: timestamp,
	}

	result := PhoneChatMessagesResult{}
	appendPhoneChatMessageResult(&result, buildPhoneChatContactIndex([]models.CloudContact{contact}), message, CloudChatMessageDTO{ID: "msg-1", UserID: 309})

	if result.UserID != 309 {
		t.Fatalf("expected result userId 309, got %d", result.UserID)
	}
	entry := result.Dates["2026-05-13"]["6580844907@c.us"]
	if entry.Contact == nil {
		t.Fatalf("expected contact detail in grouped result")
	}
	if entry.Contact.ID != 88 || entry.Contact.DisplayName != "John Tan" || entry.Contact.Phone != "6580844907" {
		t.Fatalf("unexpected contact detail: %#v", entry.Contact)
	}
	if len(entry.Messages) != 1 || entry.Messages[0].ID != "msg-1" {
		t.Fatalf("expected grouped messages, got %#v", entry.Messages)
	}
}

func TestAppendPhoneChatCallLogResultGroupsBesideDates(t *testing.T) {
	timestamp := time.Date(2026, 5, 13, 12, 0, 0, 0, time.Local)
	contact := models.CloudContact{
		BaseModel:         models.BaseModel{ID: 88},
		TenantID:          3,
		UserID:            309,
		ContactExternalID: "6580844907@c.us",
		DisplayName:       "John Tan",
		Phone:             "6580844907",
		Server:            "c.us",
		IsActive:          true,
	}
	log := CallLogDTO{
		ID:        "call-1",
		Remote:    "6580844907@c.us",
		Timestamp: timestamp,
		Type:      "voice",
	}

	result := PhoneChatMessagesResult{}
	appendPhoneChatCallLogResult(&result, buildPhoneChatContactIndex([]models.CloudContact{contact}), log, 309)

	entry := result.CallLogs["2026-05-13"]["6580844907@c.us"]
	if entry.Contact == nil {
		t.Fatalf("expected contact detail in call log grouped result")
	}
	if entry.Contact.ID != 88 || entry.Contact.DisplayName != "John Tan" {
		t.Fatalf("unexpected contact detail: %#v", entry.Contact)
	}
	if len(entry.Logs) != 1 || entry.Logs[0].ID != "call-1" {
		t.Fatalf("expected grouped call logs, got %#v", entry.Logs)
	}
}
