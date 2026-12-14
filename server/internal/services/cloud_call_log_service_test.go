package services

import (
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func TestApplyCallLogSearchFieldsUsesSelfAsCallerForOutgoing(t *testing.T) {
	user := &models.User{
		BaseModel:   models.BaseModel{ID: 365},
		ExternalID:  "6582015120@c.us",
		Phone:       "6582015120",
		DisplayName: "Acme",
	}
	record := &models.CloudCallLog{
		Remote:    "65310061289598@lid",
		From:      "78590016262217@lid",
		To:        "65310061289598@lid",
		FromMe:    true,
		Timestamp: time.Unix(1782113945, 0),
	}

	applyCallLogSearchFields(record, user)

	if record.SelfPhone != "6582015120" {
		t.Fatalf("expected self phone from user, got %q", record.SelfPhone)
	}
	if record.CallerPhone != "6582015120" {
		t.Fatalf("expected outgoing caller phone to be self phone, got %q", record.CallerPhone)
	}
	if record.CalleeExternalID != "65310061289598@lid" {
		t.Fatalf("expected outgoing callee external id to be remote, got %q", record.CalleeExternalID)
	}
	if record.RemoteExternalID != "65310061289598@lid" {
		t.Fatalf("expected remote external id, got %q", record.RemoteExternalID)
	}
}

func TestApplyCallLogSearchFieldsUsesSelfAsCalleeForIncoming(t *testing.T) {
	user := &models.User{
		BaseModel:   models.BaseModel{ID: 395},
		ExternalID:  "6591376947@c.us",
		Phone:       "6591376947",
		DisplayName: "Bright",
	}
	record := &models.CloudCallLog{
		Remote: "263019636490321@lid",
		From:   "263019636490321@lid",
		To:     "6591376947:4@c.us",
		FromMe: false,
	}

	applyCallLogSearchFields(record, user)

	if record.CalleePhone != "6591376947" {
		t.Fatalf("expected incoming callee phone to be self phone, got %q", record.CalleePhone)
	}
	if record.CallerExternalID != "263019636490321@lid" {
		t.Fatalf("expected incoming caller external id to be remote, got %q", record.CallerExternalID)
	}
	if record.RemotePhone != "" {
		t.Fatalf("lid remote phone should wait for mapping backfill, got %q", record.RemotePhone)
	}
}
