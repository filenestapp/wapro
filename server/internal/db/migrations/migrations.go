package migrations

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"gorm.io/datatypes"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

var migrationsList []func(*gorm.DB) error

// Run executes database data migrations that are not handled automatically by GORM's AutoMigrate.
func Run(db *gorm.DB) error {
    for _, migration := range migrationsList {
        if err := migration(db); err != nil {
            return err
        }
    }

	if err := migrateCampaignPayloads(db); err != nil {
		return err
	}

	if err := ensureCloudSyncFields(db); err != nil {
		return err
	}

	// Migrate time_based_replies to cloud_time_based_replies
	if err := MigrateTimeBasedRepliesToCloud(db); err != nil {
		return err
	}

	// Create cloud_plugins table
	if err := CreateCloudPluginsTable(db); err != nil {
		return err
	}

	// Migrate plugins to cloud_plugins (if old table exists)
	if err := MigratePluginsToCloud(db); err != nil {
		return err
	}

	// Drop legacy unique index on users.email so multiple WhatsApp-only seats with empty email can share a tenant
	if err := dropLegacyUserEmailUniqueIndex(db); err != nil {
		return err
	}

	// Seed admin user
	if err := SeedAdminUser(db); err != nil {
		return err
	}

	return nil
}

func migrateCampaignPayloads(db *gorm.DB) error {
	var campaigns []models.CloudCampaign

	if err := db.Where("payload IS NOT NULL AND (name = '' OR name IS NULL)").Find(&campaigns).Error; err != nil {
		return err
	}

	for i := range campaigns {
		campaign := &campaigns[i]
		if len(campaign.LegacyPayload) == 0 {
			continue
		}

		var payload map[string]any
		if err := json.Unmarshal(campaign.LegacyPayload, &payload); err != nil {
			continue
		}

		if campaign.Name == "" {
			if v, ok := payload["name"].(string); ok {
				campaign.Name = strings.TrimSpace(v)
			}
		}

		if len(campaign.ContactIDs) == 0 {
			if idsJSON := extractStringSlice(payload["contactIds"]); idsJSON != nil {
				campaign.ContactIDs = idsJSON
			}
		}

		if campaign.Status == "" {
			if v, ok := payload["status"].(string); ok {
				campaign.Status = strings.TrimSpace(v)
			}
		}

		if campaign.MessageID == nil {
			if raw, ok := payload["messageId"]; ok {
				trimmed := strings.TrimSpace(toString(raw))
				if trimmed != "" {
					campaign.MessageID = &trimmed
				}
			}
		}

		if campaign.MessageContent == "" {
			if v, ok := payload["messageContent"].(string); ok {
				campaign.MessageContent = v
			}
		}

		if len(campaign.MessageMedia) == 0 {
			if data := marshalRaw(payload["messageMedia"]); data != nil {
				campaign.MessageMedia = data
			}
		}

		if len(campaign.ContactResults) == 0 {
			if data := marshalRaw(payload["contactResults"]); data != nil {
				campaign.ContactResults = data
			}
		}

		if campaign.SuccessCount == 0 {
			if v, ok := toInt(payload["successCount"]); ok {
				campaign.SuccessCount = v
			}
		}

		if campaign.FailedCount == 0 {
			if v, ok := toInt(payload["failedCount"]); ok {
				campaign.FailedCount = v
			}
		}

		if campaign.MessageDelay == 0 {
			if v, ok := toInt(payload["messageDelay"]); ok {
				campaign.MessageDelay = normalizeDelay(v)
			} else {
				campaign.MessageDelay = normalizeDelay(0)
			}
		}

		if campaign.FailureReason == "" {
			if v, ok := payload["failureReason"].(string); ok {
				campaign.FailureReason = strings.TrimSpace(v)
			}
		}

		if campaign.ScheduledAt == nil {
			if ts := parseTimePointer(payload["scheduledAt"]); ts != nil {
				campaign.ScheduledAt = ts
			}
		}

		if campaign.CompletedAt == nil {
			if ts := parseTimePointer(payload["completedAt"]); ts != nil {
				campaign.CompletedAt = ts
			}
		}

		if campaign.PausedAt == nil {
			if ts := parseTimePointer(payload["pausedAt"]); ts != nil {
				campaign.PausedAt = ts
			}
		}

		if campaign.ResumedAt == nil {
			if ts := parseTimePointer(payload["resumedAt"]); ts != nil {
				campaign.ResumedAt = ts
			}
		}

		if campaign.FailedAt == nil {
			if ts := parseTimePointer(payload["failedAt"]); ts != nil {
				campaign.FailedAt = ts
			}
		}

		campaign.LegacyPayload = nil

		if err := db.Save(campaign).Error; err != nil {
			return err
		}
	}

	return nil
}

func extractStringSlice(value any) datatypes.JSON {
	if value == nil {
		return nil
	}

	switch v := value.(type) {
	case []string:
		if data, err := json.Marshal(v); err == nil {
			return datatypes.JSON(data)
		}
	case []any:
		list := make([]string, 0, len(v))
		for _, item := range v {
			list = append(list, toString(item))
		}
		if data, err := json.Marshal(list); err == nil {
			return datatypes.JSON(data)
		}
	}
	return nil
}

func marshalRaw(value any) datatypes.JSON {
	if value == nil {
		return nil
	}
	if data, err := json.Marshal(value); err == nil {
		return datatypes.JSON(data)
	}
	return nil
}

func toInt(value any) (int, bool) {
	switch v := value.(type) {
	case float64:
		return int(v), true
	case float32:
		return int(v), true
	case int:
		return v, true
	case int64:
		return int(v), true
	case json.Number:
		i, err := v.Int64()
		if err == nil {
			return int(i), true
		}
	case string:
		trimmed := strings.TrimSpace(v)
		if trimmed == "" {
			return 0, false
		}
		if num, err := json.Number(trimmed).Int64(); err == nil {
			return int(num), true
		}
	}
	return 0, false
}

func normalizeDelay(value int) int {
	if value <= 0 {
		return 2000
	}
	return value
}

func parseTimePointer(value any) *time.Time {
	str := toString(value)
	if str == "" {
		return nil
	}
	layouts := []string{time.RFC3339Nano, time.RFC3339}
	for _, layout := range layouts {
		if ts, err := time.Parse(layout, str); err == nil {
			utc := ts.UTC()
			return &utc
		}
	}
	return nil
}

func toString(value any) string {
	switch v := value.(type) {
	case string:
		return strings.TrimSpace(v)
	case json.Number:
		return v.String()
	case float64:
		return strings.TrimSpace(json.Number(fmt.Sprintf("%v", v)).String())
	}
	return ""
}

// ensureCloudSyncFields ensures all models have proper cloud sync fields
func ensureCloudSyncFields(db *gorm.DB) error {
	// This migration ensures all cloud sync fields are present and properly indexed
	// GORM AutoMigrate handles most of this, but we can add custom logic here if needed

	// For now, we rely on GORM AutoMigrate to handle schema changes
	// Future migrations can be added here as needed

	return nil
}

// dropLegacyUserEmailUniqueIndex drops the unique index on users.email because empty emails ("")
// on multi-seat WhatsApp-only users collide under MySQL unique constraints.
func dropLegacyUserEmailUniqueIndex(db *gorm.DB) error {
	if db.Migrator().HasIndex(&models.User{}, "idx_user_email_tenant") {
		return db.Migrator().DropIndex(&models.User{}, "idx_user_email_tenant")
	}
	return nil
}
