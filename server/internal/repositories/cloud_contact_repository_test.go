package repositories

import (
	"reflect"
	"strings"
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/datatypes"
)

func TestSanitizeCloudContactPhoneForWriteSkipsOverlongPhone(t *testing.T) {
	contact := &models.CloudContact{
		TenantID:          3,
		UserID:            12,
		ContactExternalID: "contact-1",
		Phone:             strings.Repeat("9", maxCloudContactPhoneLength+1),
	}

	sanitizeCloudContactPhoneForWrite(contact, "test")

	if contact.Phone != "" {
		t.Fatalf("expected overlong phone to be skipped, got length %d", len(contact.Phone))
	}
}

func TestSanitizeCloudContactPhoneForWriteKeepsValidPhone(t *testing.T) {
	contact := &models.CloudContact{Phone: " 6580844907 "}

	sanitizeCloudContactPhoneForWrite(contact, "test")

	if contact.Phone != "6580844907" {
		t.Fatalf("expected phone to be trimmed and kept, got %q", contact.Phone)
	}
}

func TestCloudContactMappingIdentifiersIncludeDuplicateIDsPhoneAndExternalID(t *testing.T) {
	contact := &models.CloudContact{
		ContactExternalID: "263019636490321@lid",
		Phone:             "6593424397",
		ContactInfo:       datatypes.JSON([]byte(`{"duplicateIds":["6593424397@c.us"," 6593424397@c.us "],"phone":"6593424397"}`)),
	}

	identifiers := cloudContactMappingIdentifiers(contact)

	expected := []string{"263019636490321@lid", "6593424397", "6593424397@c.us"}
	if !reflect.DeepEqual(identifiers, expected) {
		t.Fatalf("unexpected mapping identifiers: got %#v want %#v", identifiers, expected)
	}
}

func TestCloudContactMappingIdentifiersNormalizePhoneFromDuplicateID(t *testing.T) {
	contact := &models.CloudContact{
		ContactExternalID: "263019636490321@lid",
		ContactInfo:       datatypes.JSON([]byte(`{"duplicateIds":["6593424397@c.us"]}`)),
	}

	identifiers := cloudContactMappingIdentifiers(contact)

	expected := []string{"263019636490321@lid", "6593424397@c.us", "6593424397"}
	if !reflect.DeepEqual(identifiers, expected) {
		t.Fatalf("unexpected mapping identifiers: got %#v want %#v", identifiers, expected)
	}
}
