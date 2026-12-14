package services

import (
	"strings"
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"gorm.io/datatypes"
)

func TestAdminUserPhoneLookupTokensCoverCountryCodeVariants(t *testing.T) {
	tokens := adminUserPhoneLookupTokens("+65 8084-4907")
	required := []string{"65 8084-4907", "6580844907", "80844907"}

	seen := make(map[string]bool, len(tokens))
	for _, token := range tokens {
		seen[token] = true
	}

	for _, token := range required {
		if !seen[token] {
			t.Fatalf("expected phone lookup tokens to include %q, got %#v", token, tokens)
		}
	}
}

func TestAdminUserPhoneLookupUsesUsersPhoneWithoutContactJoin(t *testing.T) {
	expression := adminUserPhoneLookupNormalizedExpression()
	if !strings.Contains(expression, "users.phone") {
		t.Fatalf("expected phone lookup to use users.phone, got %s", expression)
	}
	if strings.Contains(expression, "cloud_contacts") || strings.Contains(expression, "JOIN") {
		t.Fatalf("phone lookup should resolve user_id before listing contacts, got %s", expression)
	}
}

func TestAdminContactSearchFieldsCoverPhoneAndNames(t *testing.T) {
	fields := adminContactSearchFields()
	required := []string{
		"cloud_contacts.contact_external_id",
		"cloud_contacts.display_name",
		"cloud_contacts.phone",
		"CAST(cloud_contacts.contact_info AS CHAR)",
	}

	seen := make(map[string]bool, len(fields))
	for _, field := range fields {
		seen[field] = true
	}

	for _, field := range required {
		if !seen[field] {
			t.Fatalf("expected admin contact search fields to include %s, got %#v", field, fields)
		}
	}
}

func TestAdminContactAvatarSelectExpressionCoversSyncedAvatarPaths(t *testing.T) {
	expression := adminContactAvatarSelectExpression()
	required := []string{
		"cloud_contacts.custom_data",
		"cloud_contacts.contact_info",
		"$.profilePicThumb",
		"$.profilePicThumbObj.img",
		"$.profilePicThumbObj.imgFull",
		"$.profilePicUrl",
		"contact_avatar",
	}

	for _, token := range required {
		if !strings.Contains(expression, token) {
			t.Fatalf("expected avatar select expression to contain %q, got %s", token, expression)
		}
	}
}

func TestAdminContactByChatUserConditionsIncludeScope(t *testing.T) {
	tenantID := uint(7)
	conditions, args := adminContactByChatUserConditions(&tenantID, 42, "6580844907@c.us")
	joined := strings.Join(conditions, " AND ")

	requiredConditions := []string{
		"cloud_contacts.is_deleted = ?",
		"cloud_contacts.contact_external_id = ?",
		"cloud_contacts.user_id = ?",
		"cloud_contacts.tenant_id = ?",
	}
	for _, condition := range requiredConditions {
		if !strings.Contains(joined, condition) {
			t.Fatalf("expected conditions to include %q, got %#v", condition, conditions)
		}
	}

	if len(args) != 4 {
		t.Fatalf("expected 4 query args, got %#v", args)
	}
	if args[1] != "6580844907@c.us" || args[2] != uint(42) || args[3] != tenantID {
		t.Fatalf("unexpected query args: %#v", args)
	}
}

func TestAdminContactByChatIDConditionsIncludeOptionalTenantScope(t *testing.T) {
	tenantID := uint(7)
	conditions, args := adminContactByChatIDConditions(&tenantID, "120363123456789012@g.us")
	joined := strings.Join(conditions, " AND ")

	requiredConditions := []string{
		"cloud_contacts.is_deleted = ?",
		"cloud_contacts.contact_external_id = ?",
		"cloud_contacts.tenant_id = ?",
	}
	for _, condition := range requiredConditions {
		if !strings.Contains(joined, condition) {
			t.Fatalf("expected conditions to include %q, got %#v", condition, conditions)
		}
	}
	if strings.Contains(joined, "cloud_contacts.user_id") {
		t.Fatalf("chat ID lookup should not require user_id, got %#v", conditions)
	}
	if len(args) != 3 || args[1] != "120363123456789012@g.us" || args[2] != tenantID {
		t.Fatalf("unexpected query args: %#v", args)
	}

	globalConditions, globalArgs := adminContactByChatIDConditions(nil, "6580844907@c.us")
	globalJoined := strings.Join(globalConditions, " AND ")
	if strings.Contains(globalJoined, "cloud_contacts.tenant_id") {
		t.Fatalf("global chat ID lookup should not add tenant condition, got %#v", globalConditions)
	}
	if len(globalArgs) != 2 || globalArgs[1] != "6580844907@c.us" {
		t.Fatalf("unexpected global query args: %#v", globalArgs)
	}
}

func TestFilterHasChatContactsDedupeByExternalID(t *testing.T) {
	contacts := []models.CloudContact{
		{
			ContactExternalID: "6580844907@c.us",
			UserID:            1,
			ContactInfo:       datatypes.JSON([]byte(`{"hasChat":true}`)),
		},
		{
			ContactExternalID: "6580844907@c.us",
			UserID:            2,
			ContactInfo:       datatypes.JSON([]byte(`{"hasChat":true}`)),
		},
		{
			ContactExternalID: "6580844908@c.us",
			UserID:            3,
			ContactInfo:       datatypes.JSON([]byte(`{"hasChat":false}`)),
		},
		{
			ContactExternalID: "6580844909@c.us",
			UserID:            4,
			ContactInfo:       datatypes.JSON([]byte(`{"displayName":"No chat flag"}`)),
		},
		{
			ContactExternalID: "",
			UserID:            5,
			ContactInfo:       datatypes.JSON([]byte(`{"hasChat":true}`)),
		},
	}

	filtered := filterHasChatContactsDedupeByExternalID(contacts)
	if len(filtered) != 1 {
		t.Fatalf("expected one has-chat contact after external ID dedupe, got %#v", filtered)
	}
	if filtered[0].ContactExternalID != "6580844907@c.us" || filtered[0].UserID != 1 {
		t.Fatalf("unexpected filtered contact: %#v", filtered[0])
	}
}

func TestExtractContactAvatarCoversCustomDataProfilePictureFields(t *testing.T) {
	cases := []struct {
		name string
		data map[string]any
		want string
	}{
		{
			name: "custom data profilePicThumb",
			data: map[string]any{"profilePicThumb": "https://example.com/thumb.jpg"},
			want: "https://example.com/thumb.jpg",
		},
		{
			name: "auth profilePicUrl",
			data: map[string]any{"profilePicUrl": "https://example.com/profile.jpg"},
			want: "https://example.com/profile.jpg",
		},
		{
			name: "nested profile picture object",
			data: map[string]any{
				"profilePicThumbObj": map[string]any{
					"imgFull": "https://example.com/full.jpg",
				},
			},
			want: "https://example.com/full.jpg",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := extractContactAvatar(tc.data); got != tc.want {
				t.Fatalf("expected avatar %q, got %q", tc.want, got)
			}
		})
	}
}
