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

func TestCloudContactMappingIdentifiersUseOnlyPairsOfIDs(t *testing.T) {
	for name, test := range map[string]struct{ id, duplicates string }{
		"several":              {"1@c.us", `["2@lid","3@lid"]`},
		"two without a number": {"1@lid", `["2@lid"]`},
		"two with a number":    {"1@c.us", `["2@c.us"]`},
		"no list":              {"1@lid", `"2@c.us"`},
		"an empty list":        {"1@lid", `[]`},
		"a group":              {"1@g.us", `["2@lid"]`},
		"the own ID":           {"1@lid", `["1@lid"]`},
	} {
		contact := &models.CloudContact{ContactExternalID: test.id, ContactInfo: datatypes.JSON(`{"duplicateIds":` + test.duplicates + `}`)}
		for _, identifier := range cloudContactMappingIdentifiers(contact) {
			if identifier != test.id && identifier != "1" {
				t.Errorf("%s: %q", name, identifier)
			}
		}
	}
}
