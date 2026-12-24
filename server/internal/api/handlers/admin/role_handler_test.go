package admin

import "testing"

func TestDefaultAdminRoleCanRemoveAdministrators(t *testing.T) {
	if !hasAdminRolePermission(defaultAdminRolePermissions("admin"), "admin_users:delete") {
		t.Fatal("the admin role must include admin_users:delete")
	}
	if hasAdminRolePermission(defaultAdminRolePermissions("viewer"), "admin_users:delete") {
		t.Fatal("the viewer role must not include admin_users:delete")
	}
}

func TestDefaultAdminRolePermissionsIncludeChatMessagesGetByPhone(t *testing.T) {
	for _, role := range []string{"admin", "viewer"} {
		permissions := defaultAdminRolePermissions(role)
		if !hasAdminRolePermission(permissions, "chat_messages:get_by_phone") {
			t.Fatalf("expected %s role to include chat_messages:get_by_phone, got %#v", role, permissions)
		}
		if !hasAdminRolePermission(permissions, "chat_messages:get_by_contact_phone") {
			t.Fatalf("expected %s role to include chat_messages:get_by_contact_phone, got %#v", role, permissions)
		}
		if !hasAdminRolePermission(permissions, "chat_messages:get_group_chat") {
			t.Fatalf("expected %s role to include chat_messages:get_group_chat, got %#v", role, permissions)
		}
		if !hasAdminRolePermission(permissions, "contacts:list_by_whatsapp_user_phone") {
			t.Fatalf("expected %s role to include contacts:list_by_whatsapp_user_phone, got %#v", role, permissions)
		}
		if !hasAdminRolePermission(permissions, "contacts:get_by_chat_id") {
			t.Fatalf("expected %s role to include contacts:get_by_chat_id, got %#v", role, permissions)
		}
		if !hasAdminRolePermission(permissions, "call_logs:list_by_participants") {
			t.Fatalf("expected %s role to include call_logs:list_by_participants, got %#v", role, permissions)
		}
	}
}

func TestGetByPhoneIsReadLikeAdminRoleAction(t *testing.T) {
	if !isReadLikeAdminRoleAction("get_by_phone") {
		t.Fatal("expected get_by_phone to be treated as a read-like admin role action")
	}
	if !isReadLikeAdminRoleAction("get_by_contact_phone") {
		t.Fatal("expected get_by_contact_phone to be treated as a read-like admin role action")
	}
	if !isReadLikeAdminRoleAction("get_group_chat") {
		t.Fatal("expected get_group_chat to be treated as a read-like admin role action")
	}
	if !isReadLikeAdminRoleAction("list_by_whatsapp_user_phone") {
		t.Fatal("expected list_by_whatsapp_user_phone to be treated as a read-like admin role action")
	}
	if !isReadLikeAdminRoleAction("get_by_chat_id") {
		t.Fatal("expected get_by_chat_id to be treated as a read-like admin role action")
	}
	if !isReadLikeAdminRoleAction("list_by_participants") {
		t.Fatal("expected list_by_participants to be treated as a read-like admin role action")
	}
	if !isReadLikeAdminRoleAction("list_by_direction") {
		t.Fatal("expected list_by_direction to be treated as a read-like admin role action")
	}
}

func hasAdminRolePermission(permissions []string, expected string) bool {
	for _, permission := range permissions {
		if permission == expected {
			return true
		}
	}
	return false
}
