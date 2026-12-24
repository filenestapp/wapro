package services

import (
	"bufio"
	"context"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type PermissionSyncService interface {
	SyncAdminPermissions(ctx context.Context) error
}

type permissionSyncService struct {
	db *gorm.DB
}

func NewPermissionSyncService(db *gorm.DB) PermissionSyncService {
	return &permissionSyncService{db: db}
}

// SyncAdminPermissions syncs all admin permissions with the database by extracting them from routes_admin.go
// and merging them with the fallback catalog. The fallback catalog is always included so startup sync
// is a gap-filling operation even when route extraction is incomplete in a given runtime environment.
func (s *permissionSyncService) SyncAdminPermissions(ctx context.Context) error {
	// Extract permissions from routes_admin.go
	expectedPermissions, err := s.extractPermissionsFromRoutes()
	if err != nil {
		log.Printf("Warning: Failed to extract permissions from routes: %v", err)
		log.Printf("Falling back to hardcoded permissions...")
	}

	expectedPermissions = mergeAdminPermissions(expectedPermissions, s.getHardcodedPermissions())

	log.Printf("Found %d permissions to sync", len(expectedPermissions))

	// Get existing permissions from database
	var existingPermissions []models.AdminPermission
	if err := s.db.WithContext(ctx).Find(&existingPermissions).Error; err != nil {
		return fmt.Errorf("failed to fetch existing permissions: %w", err)
	}

	// Create a map of existing permissions for quick lookup
	existingMap := make(map[string]models.AdminPermission)
	for _, perm := range existingPermissions {
		existingMap[perm.Name] = perm
	}

	// Track permissions to be added or updated
	var toCreate []models.AdminPermission
	var toUpdate []models.AdminPermission

	for _, expectedPerm := range expectedPermissions {
		if existing, exists := existingMap[expectedPerm.Name]; exists {
			// Check if permission needs update
			if existing.DisplayName != expectedPerm.DisplayName ||
				existing.Resource != expectedPerm.Resource ||
				existing.Action != expectedPerm.Action ||
				existing.Description != expectedPerm.Description {

				existing.DisplayName = expectedPerm.DisplayName
				existing.Resource = expectedPerm.Resource
				existing.Action = expectedPerm.Action
				existing.Description = expectedPerm.Description
				toUpdate = append(toUpdate, existing)
			}
		} else {
			// Permission doesn't exist, add it
			toCreate = append(toCreate, expectedPerm)
		}
	}

	// Create new permissions
	if len(toCreate) > 0 {
		if err := s.db.WithContext(ctx).Create(&toCreate).Error; err != nil {
			return fmt.Errorf("failed to create permissions: %w", err)
		}
		log.Printf("Created %d new admin permissions", len(toCreate))
		for _, perm := range toCreate {
			log.Printf("  + %s (%s)", perm.Name, perm.DisplayName)
		}
	}

	// Update existing permissions
	if len(toUpdate) > 0 {
		for _, perm := range toUpdate {
			if err := s.db.WithContext(ctx).Save(&perm).Error; err != nil {
				return fmt.Errorf("failed to update permission %s: %w", perm.Name, err)
			}
		}
		log.Printf("Updated %d admin permissions", len(toUpdate))
		for _, perm := range toUpdate {
			log.Printf("  ~ %s (%s)", perm.Name, perm.DisplayName)
		}
	}

	if len(toCreate) == 0 && len(toUpdate) == 0 {
		log.Printf("Admin permissions are up to date")
	}

	return nil
}

// Helper function to extract resource and action from permission name
func parsePermissionName(name string) (resource, action string) {
	parts := strings.Split(name, ":")
	if len(parts) == 2 {
		return parts[0], parts[1]
	}
	return name, "unknown"
}

func buildAdminPermission(name string) models.AdminPermission {
	resource, action := parsePermissionName(name)
	return models.AdminPermission{
		Name:        name,
		DisplayName: generateDisplayName(resource, action),
		Resource:    resource,
		Action:      action,
		Description: generateDescription(resource, action),
	}
}

func mergeAdminPermissions(permissionSets ...[]models.AdminPermission) []models.AdminPermission {
	names := make([]string, 0)
	byName := make(map[string]models.AdminPermission)
	for _, permissionSet := range permissionSets {
		for _, permission := range permissionSet {
			permission.Name = strings.TrimSpace(permission.Name)
			if permission.Name == "" {
				continue
			}
			if _, exists := byName[permission.Name]; !exists {
				names = append(names, permission.Name)
			}
			byName[permission.Name] = permission
		}
	}

	merged := make([]models.AdminPermission, 0, len(names))
	for _, name := range names {
		merged = append(merged, byName[name])
	}
	return merged
}

func mergeAdminPermissionNames(permissionSets ...[]string) []string {
	modelSets := make([][]models.AdminPermission, 0, len(permissionSets))
	for _, permissionSet := range permissionSets {
		modelPermissions := make([]models.AdminPermission, 0, len(permissionSet))
		for _, name := range permissionSet {
			modelPermissions = append(modelPermissions, buildAdminPermission(name))
		}
		modelSets = append(modelSets, modelPermissions)
	}

	mergedPermissions := mergeAdminPermissions(modelSets...)
	names := make([]string, 0, len(mergedPermissions))
	for _, permission := range mergedPermissions {
		names = append(names, permission.Name)
	}
	return names
}

// extractPermissionsFromRoutes reads routes_admin.go and extracts all permission strings
func (s *permissionSyncService) extractPermissionsFromRoutes() ([]models.AdminPermission, error) {
	// Find the routes_admin.go file
	routesFile := filepath.Join("internal", "api", "routes_admin.go")

	// Try different potential locations
	possiblePaths := []string{
		routesFile,
		filepath.Join("..", routesFile),
		filepath.Join("..", "..", routesFile),
	}

	var filePath string
	var fileFound bool

	for _, path := range possiblePaths {
		if _, err := os.Stat(path); err == nil {
			filePath = path
			fileFound = true
			break
		}
	}

	if !fileFound {
		return nil, fmt.Errorf("routes_admin.go not found in any of the expected locations")
	}

	log.Printf("Extracting permissions from: %s", filePath)

	file, err := os.Open(filePath)
	if err != nil {
		return nil, fmt.Errorf("failed to open routes file: %w", err)
	}
	defer file.Close()

	// Regular expression to match AdminPermissionRequired calls
	// Matches: middleware.AdminPermissionRequired(deps.AdminAuthService, "permission:action")
	permRegex := regexp.MustCompile(`AdminPermissionRequired\([^,]+,\s*"([^"]+)"\)`)

	permissionsMap := make(map[string]bool)
	scanner := bufio.NewScanner(file)
	lineNumber := 0

	for scanner.Scan() {
		lineNumber++
		line := scanner.Text()

		// Find all permission matches in the line
		matches := permRegex.FindAllStringSubmatch(line, -1)
		for _, match := range matches {
			if len(match) > 1 {
				permName := match[1]
				permissionsMap[permName] = true
				log.Printf("  Found permission at line %d: %s", lineNumber, permName)
			}
		}
	}

	if err := scanner.Err(); err != nil {
		return nil, fmt.Errorf("error reading routes file: %w", err)
	}

	// Convert map to slice of AdminPermission models
	var permissions []models.AdminPermission
	for permName := range permissionsMap {
		permissions = append(permissions, buildAdminPermission(permName))
	}

	log.Printf("Extracted %d unique permissions from routes", len(permissions))
	return permissions, nil
}

// generateDisplayName creates a human-readable display name from resource and action
func generateDisplayName(resource, action string) string {
	// Convert snake_case to Title Case
	resourceTitle := toTitleCase(strings.ReplaceAll(resource, "_", " "))

	actionMap := map[string]string{
		"read":                        "View",
		"list":                        "List",
		"get":                         "View",
		"create":                      "Create",
		"update":                      "Update",
		"delete":                      "Delete",
		"dashboard":                   "View Dashboard",
		"tenant_growth":               "View Tenant Growth",
		"user_activity":               "View User Activity",
		"top_tenants":                 "View Top Tenants",
		"system_health":               "View System Health",
		"recent_activity":             "View Recent Activity",
		"cleanup":                     "Cleanup",
		"deactivate":                  "Deactivate",
		"deactivate_user":             "Deactivate User",
		"list_by_participants":        "List By Participants",
		"list_by_direction":           "List By Direction",
		"list_chats":                  "List Chats",
		"get_chat":                    "View Chat",
		"get_group_chat":              "View Group Chat Messages",
		"get_contact_messages":        "View Contact Messages",
		"get_by_phone":                "View Messages By Phone",
		"get_by_contact_phone":        "View Messages By Contact Phone",
		"list_by_whatsapp_user_phone": "List By WhatsApp User Phone",
		"get_by_chat_user":            "Get By Chat User",
		"get_by_chat_id":              "Get By Chat ID",
		"test_contact_messages":       "Test Contact Messages",
		"popular":                     "View Popular",
		"stats":                       "View Stats",
		"get_permissions":             "View Permissions",
		"update_permissions":          "Update Permissions",
		"get_actions":                 "View Actions",
		"update_actions":              "Update Actions",
		"error_statistics":            "View Error Statistics",
		"manage":                      "Manage",
	}

	actionTitle := actionMap[action]
	if actionTitle == "" {
		actionTitle = toTitleCase(action)
	}

	return fmt.Sprintf("%s %s", actionTitle, resourceTitle)
}

// generateDescription creates a description from resource and action
func generateDescription(resource, action string) string {
	// Convert snake_case to readable format
	resourceReadable := strings.ReplaceAll(resource, "_", " ")

	actionMap := map[string]string{
		"read":                        "View %s list and details",
		"list":                        "List %s",
		"get":                         "View %s detail",
		"create":                      "Create new %s",
		"update":                      "Update %s information",
		"delete":                      "Delete %s",
		"dashboard":                   "View %s dashboard",
		"tenant_growth":               "View %s tenant growth",
		"user_activity":               "View %s user activity",
		"top_tenants":                 "View %s top tenants",
		"system_health":               "View %s system health",
		"recent_activity":             "View %s recent activity",
		"cleanup":                     "Cleanup %s",
		"deactivate":                  "Deactivate %s",
		"deactivate_user":             "Deactivate user %s",
		"list_by_participants":        "List %s by from/to participants",
		"list_by_direction":           "List %s by direction",
		"list_chats":                  "List %s chats",
		"get_chat":                    "View %s chat",
		"get_group_chat":              "View %s group chat messages",
		"get_contact_messages":        "View %s contact messages",
		"get_by_phone":                "View %s messages by phone",
		"get_by_contact_phone":        "View %s messages by contact phone",
		"list_by_whatsapp_user_phone": "List %s by WhatsApp user phone",
		"get_by_chat_user":            "Get %s by chat user",
		"get_by_chat_id":              "Get %s by chat ID",
		"test_contact_messages":       "Test %s contact messages",
		"popular":                     "View popular %s",
		"stats":                       "View %s stats",
		"get_permissions":             "View %s permissions",
		"update_permissions":          "Update %s permissions",
		"get_actions":                 "View %s actions",
		"update_actions":              "Update %s actions",
		"error_statistics":            "View %s error statistics",
		"manage":                      "Manage %s",
	}

	template := actionMap[action]
	if template == "" {
		template = "Perform " + action + " on %s"
	}

	return fmt.Sprintf(template, resourceReadable)
}

// toTitleCase converts a string to Title Case
func toTitleCase(s string) string {
	words := strings.Fields(s)
	for i, word := range words {
		if len(word) > 0 {
			words[i] = strings.ToUpper(string(word[0])) + strings.ToLower(word[1:])
		}
	}
	return strings.Join(words, " ")
}

// getHardcodedPermissions returns the fallback hardcoded permissions
// This is used if automatic extraction fails
func (s *permissionSyncService) getHardcodedPermissions() []models.AdminPermission {
	names := []string{
		"admin_users:list", "admin_users:get", "admin_users:create", "admin_users:update", "admin_users:delete",
		"users:list", "users:get", "users:create", "users:update", "users:delete",
		"analytics:dashboard", "analytics:tenant_growth", "analytics:user_activity", "analytics:top_tenants", "analytics:system_health", "analytics:recent_activity",
		"tenants:list", "tenants:get", "tenants:create", "tenants:update", "tenants:delete",
		"contacts:list", "contacts:get", "contacts:list_by_whatsapp_user_phone", "contacts:get_by_chat_user", "contacts:get_by_chat_id", "contacts:create", "contacts:update", "contacts:delete",
		"knowledge:list", "knowledge:get", "knowledge:create", "knowledge:update", "knowledge:delete",
		"messages:list", "messages:get", "messages:delete",
		"call_logs:list", "call_logs:get", "call_logs:list_by_participants", "call_logs:delete",
		"todos:list", "todos:get", "todos:delete",
		"campaigns:list", "campaigns:get", "campaigns:delete",
		"time_based_replies:list", "time_based_replies:get", "time_based_replies:delete",
		"chat_messages:list", "chat_messages:list_chats", "chat_messages:get_chat", "chat_messages:get_group_chat", "chat_messages:search_group_messages", "chat_messages:get_contact_messages", "chat_messages:get_by_phone", "chat_messages:get_by_contact_phone", "chat_messages:test_contact_messages",
		"custom_tags:list", "custom_tags:get", "custom_tags:delete",
		"media_tags:list", "media_tags:get", "media_tags:popular", "media_tags:create", "media_tags:update", "media_tags:delete",
		"media:list", "media:get", "media:stats", "media:create", "media:update", "media:delete",
		"settings:list", "settings:get",
		"permissions:list", "permissions:get", "permissions:create", "permissions:update", "permissions:delete",
		"roles:list", "roles:get", "roles:create", "roles:update", "roles:delete",
		"sessions:list", "sessions:get", "sessions:deactivate", "sessions:delete", "sessions:cleanup", "sessions:deactivate_user",
		"api_keys:list", "api_keys:get", "api_keys:create", "api_keys:update", "api_keys:delete",
		"swagger:get",
		"actions:list", "actions:get", "actions:create", "actions:update", "actions:delete",
		"cloud_actions:list", "cloud_actions:get", "cloud_actions:create", "cloud_actions:update", "cloud_actions:delete",
		"whatsapp_roles:list", "whatsapp_roles:get", "whatsapp_roles:create", "whatsapp_roles:update", "whatsapp_roles:delete", "whatsapp_roles:get_permissions", "whatsapp_roles:update_permissions", "whatsapp_roles:get_actions", "whatsapp_roles:update_actions",
		"logs:list", "logs:get", "logs:error_statistics", "logs:cleanup",
		"tenant_public_configs:get", "tenant_public_configs:update",
		"billing:manage",
		"seats:list", "seats:manage",
		"desktop_updates:prepare", "desktop_updates:publish",
	}

	permissions := make([]models.AdminPermission, 0, len(names))
	for _, name := range names {
		permissions = append(permissions, buildAdminPermission(name))
	}
	return permissions
}
