package services

import (
	"strings"
	"testing"
)

func TestDTOToCloudContactModelExtractsIndexedContactFields(t *testing.T) {
	model, err := dtoToCloudContactModel(CloudContactDTO{
		ID: "6580844907@c.us",
		ContactInfo: map[string]any{
			"server":      "c.us",
			"displayName": "Alice Tan",
			"phone":       "6580844907",
		},
		IsActive: true,
		Version:  2,
		Source:   "client",
	}, 3, 12)
	if err != nil {
		t.Fatalf("dtoToCloudContactModel returned error: %v", err)
	}

	if model.Server != "c.us" {
		t.Fatalf("expected server to be extracted, got %q", model.Server)
	}
	if model.DisplayName != "Alice Tan" {
		t.Fatalf("expected display name to be extracted, got %q", model.DisplayName)
	}
	if model.Phone != "6580844907" {
		t.Fatalf("expected phone to be extracted, got %q", model.Phone)
	}
}

func TestExtractContactIndexedFieldsFallsBackToPhoneNumberObject(t *testing.T) {
	server, displayName, phone := extractContactIndexedFields(map[string]any{
		"id": map[string]any{
			"server": "lid",
			"user":   "65039226687688",
		},
		"pushname": "Support Agent",
		"phoneNumber": map[string]any{
			"user": "6588880000",
		},
	})

	if server != "lid" {
		t.Fatalf("expected server fallback from id object, got %q", server)
	}
	if displayName != "Support Agent" {
		t.Fatalf("expected display name fallback from pushname, got %q", displayName)
	}
	if phone != "6588880000" {
		t.Fatalf("expected phone fallback from phoneNumber.user, got %q", phone)
	}
}

func TestExtractContactIndexedFieldsSkipsOverlongPhone(t *testing.T) {
	_, _, phone := extractContactIndexedFields(map[string]any{
		"phone": strings.Repeat("9", maxCloudContactPhoneLength+1),
	})

	if phone != "" {
		t.Fatalf("expected overlong phone to be skipped, got length %d", len(phone))
	}
}

func TestCloudContactPartialImportPreservesOmittedFields(t *testing.T) {
	c, err := dtoToCloudContactModel(CloudContactDTO{
		ID: "fixture@lid", IsActive: true,
		ContactInfo: map[string]any{"phone": "123", "name": "before"},
		CustomData:  map[string]any{"notes": "original", "customTags": []any{"tag"}},
	}, 1, 2)
	if err != nil {
		t.Fatal(err)
	}
	patch := UpdateContactInput{ContactInfo: map[string]any{"name": "after"}, CustomData: map[string]any{"customTags": []any{"tag"}}}
	if same, err := matchesContactPatch(c, patch); err != nil || same {
		t.Fatalf("missed change, err=%v", err)
	}
	if err := mergeContactFields(c, patch.ContactInfo, patch.CustomData); err != nil {
		t.Fatal(err)
	}
	if same, err := matchesContactPatch(c, patch); err != nil || !same {
		t.Fatalf("missed retry, err=%v", err)
	}
	dto, err := makeContactDTO(c)
	if err != nil {
		t.Fatal(err)
	}
	if c.DisplayName != "after" || c.Phone != "123" || dto.CustomData["notes"] != "original" {
		t.Fatal("lost fields on partial import")
	}
	inactive := false
	patch.IsActive = &inactive
	if same, err := matchesContactPatch(c, patch); err != nil || same {
		t.Fatalf("missed explicit inactive flag, err=%v", err)
	}
}
