package services

import (
	"strings"
	"testing"
)

func TestMergeAdminPermissionsAlwaysKeepsHardcodedFallbacks(t *testing.T) {
	routePermissions := []string{
		"chat_messages:list",
		"chat_messages:get_chat",
	}
	hardcodedPermissions := []string{
		"chat_messages:list",
		"chat_messages:get_by_phone",
		"chat_messages:get_by_contact_phone",
		"chat_messages:get_group_chat",
	}

	merged := mergeAdminPermissionNames(routePermissions, hardcodedPermissions)

	if !containsPermissionName(merged, "chat_messages:get_by_phone") {
		t.Fatalf("expected hardcoded fallback permission chat_messages:get_by_phone to be kept, got %#v", merged)
	}
	if !containsPermissionName(merged, "chat_messages:get_group_chat") {
		t.Fatalf("expected hardcoded fallback permission chat_messages:get_group_chat to be kept, got %#v", merged)
	}
	if !containsPermissionName(merged, "chat_messages:get_by_contact_phone") {
		t.Fatalf("expected hardcoded fallback permission chat_messages:get_by_contact_phone to be kept, got %#v", merged)
	}
}

func TestPermissionLabelsSupportContactsByWhatsAppUserPhone(t *testing.T) {
	if got := generateDisplayName("contacts", "list_by_whatsapp_user_phone"); got != "List By WhatsApp User Phone Contacts" {
		t.Fatalf("display name = %q", got)
	}
	if got := generateDescription("contacts", "list_by_whatsapp_user_phone"); !strings.Contains(got, "WhatsApp user phone") {
		t.Fatalf("expected description to mention WhatsApp user phone, got %q", got)
	}
}

func TestPermissionLabelsSupportContactByChatUser(t *testing.T) {
	if got := generateDisplayName("contacts", "get_by_chat_user"); got != "Get By Chat User Contacts" {
		t.Fatalf("display name = %q", got)
	}
	if got := generateDescription("contacts", "get_by_chat_user"); !strings.Contains(got, "chat user") {
		t.Fatalf("expected description to mention chat user, got %q", got)
	}
}

func TestPermissionLabelsSupportContactByChatID(t *testing.T) {
	if got := generateDisplayName("contacts", "get_by_chat_id"); got != "Get By Chat ID Contacts" {
		t.Fatalf("display name = %q", got)
	}
	if got := generateDescription("contacts", "get_by_chat_id"); !strings.Contains(got, "chat ID") {
		t.Fatalf("expected description to mention chat ID, got %q", got)
	}
}

func TestPermissionLabelsSupportCallLogsByParticipants(t *testing.T) {
	if got := generateDisplayName("call_logs", "list_by_participants"); got != "List By Participants Call Logs" {
		t.Fatalf("display name = %q", got)
	}
	if got := generateDescription("call_logs", "list_by_participants"); !strings.Contains(got, "from/to participants") {
		t.Fatalf("expected description to mention from/to participants, got %q", got)
	}
}

func TestPermissionLabelsSupportChatMessagesByContactPhone(t *testing.T) {
	if got := generateDisplayName("chat_messages", "get_by_contact_phone"); got != "View Messages By Contact Phone Chat Messages" {
		t.Fatalf("display name = %q", got)
	}
	if got := generateDescription("chat_messages", "get_by_contact_phone"); !strings.Contains(got, "contact phone") {
		t.Fatalf("expected description to mention contact phone, got %q", got)
	}
}

func containsPermissionName(names []string, expected string) bool {
	for _, name := range names {
		if name == expected {
			return true
		}
	}
	return false
}
