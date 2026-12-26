package services

import (
	"context"
	"errors"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// createBaselineTables creates the tables as the migration does, with its keys, not as AutoMigrate.
func createBaselineTables(t *testing.T, db *gorm.DB, names ...string) {
	t.Helper()
	migration, err := os.ReadFile("../../migrations/000001_baseline_current_schema_mysql.sql")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range names {
		table := regexp.MustCompile("(?s)CREATE TABLE IF NOT EXISTS `" + name + "` .*?;\n").FindString(string(migration))
		if table == "" {
			t.Fatalf("no table %s in the migration", name)
		}
		if err := db.Exec(table).Error; err != nil {
			t.Fatal(name, err)
		}
	}
}

// applyMigration runs a migration as the script does: its statements one after the other in one session.
func applyMigration(t *testing.T, db *gorm.DB, name string) error {
	t.Helper()
	migration, err := os.ReadFile("../../migrations/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return db.Connection(func(session *gorm.DB) error {
		for _, statement := range strings.Split(string(migration), ";\n") {
			if strings.TrimSpace(statement) == "" {
				continue
			}
			if err := session.Session(&gorm.Session{NewDB: true}).Exec(statement).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

// Two seats of a workspace can upload the same ID, as both sides of a call do. Each seat reads and
// changes only its own record.
func TestSyncRecordsBelongToOneSeatMySQL(t *testing.T) {
	db := newSeatDatabase(t)
	createBaselineTables(t, db, "cloud_call_logs", "cloud_ai_prompts", "cloud_ai_analysis_reports", "cloud_media", "cloud_media_tags", "cloud_campaigns")
	if err := applyMigration(t, db, "20261226_001_campaign_devices_mysql.sql"); err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&models.FileUpload{}, &models.FileUploadUser{}); err != nil { // a deleted media entry releases its file
		t.Fatal(err)
	}
	if err := db.Migrator().AddColumn(&models.CloudMedia{}, "RemovedAt"); err != nil {
		t.Fatal(err)
	}
	home := models.Tenant{Code: "home", ExternalID: "home", IsActive: true}
	next := models.Tenant{Code: "next", ExternalID: "next", IsActive: true}
	createCredentialFixtures(t, db, &home, &next)
	first := models.User{TenantID: home.ID, ExternalID: "6580000001@c.us", Status: "active"}
	second := models.User{TenantID: home.ID, ExternalID: "6580000002@c.us", Status: "active"}
	createCredentialFixtures(t, db, &first, &second)

	ctx, start := context.Background(), time.Now().UTC().Truncate(time.Second)
	calls := NewCloudCallLogService(repositories.NewCloudCallLogRepository(db))
	prompts := NewCloudAIPromptService(repositories.NewCloudAIPromptRepository(db))
	reports := NewCloudAIAnalysisReportService(repositories.NewCloudAIAnalysisReportRepository(db))
	media := NewCloudMediaService(repositories.NewCloudMediaRepository(db), func(context.Context, uint) (int64, error) { return 1 << 40, nil })
	tags := NewCloudMediaTagService(repositories.NewCloudMediaTagRepository(db))

	type upload struct {
		text    string
		version uint
		deleted bool
	}
	for _, kind := range []struct {
		name, table, column, idColumn string
		push                          func(tenant *models.Tenant, user *models.User, in upload) error
		visible                       func(user *models.User) (int, error)
	}{
		{"call logs", "cloud_call_logs", "call_outcome", "call_id",
			func(tenant *models.Tenant, user *models.User, in upload) error {
				_, err := calls.Push(ctx, tenant, user, []CloudCallLogUpsert{{ID: "same", Payload: map[string]any{"callOutcome": in.text}, UpdatedAt: start, Version: in.version, Deleted: in.deleted}})
				return err
			},
			func(user *models.User) (int, error) {
				items, err := calls.ListByUserAndSince(ctx, user, time.Time{})
				return len(items), err
			}},
		{"AI prompts", "cloud_ai_prompts", "name", "external_id",
			func(tenant *models.Tenant, user *models.User, in upload) error {
				_, err := prompts.Push(ctx, tenant, user, []CloudAIPromptUpsert{{ID: "same", Name: in.text, Content: "c", Type: "custom", UpdatedAt: start, Version: in.version, Deleted: in.deleted}})
				return err
			},
			func(user *models.User) (int, error) {
				items, err := prompts.ListAIPromptsByUserAndSince(ctx, user, time.Time{})
				return len(items), err
			}},
		{"AI reports", "cloud_ai_analysis_reports", "title", "external_id",
			func(tenant *models.Tenant, user *models.User, in upload) error {
				_, err := reports.Push(ctx, tenant, user, []CloudAIAnalysisReportUpsert{{ID: "same", Title: in.text, Status: "completed", Version: in.version, Deleted: in.deleted}})
				return err
			},
			func(user *models.User) (int, error) {
				items, err := reports.ListAIAnalysisReportsByUser(ctx, user, 0)
				return len(items), err
			}},
		{"media", "cloud_media", "name", "media_id",
			func(tenant *models.Tenant, user *models.User, in upload) error {
				_, err := media.Push(ctx, tenant, user, []CloudMediaUpsert{{ID: "same", Name: in.text, OriginalName: "o", Type: "image", Url: "u", MimeType: "image/png", UpdatedAt: start, Version: in.version, Deleted: in.deleted}})
				return err
			},
			func(user *models.User) (int, error) {
				items, err := media.ListByUser(ctx, user)
				return len(items), err
			}},
		{"media tags", "cloud_media_tags", "name", "tag_id",
			func(tenant *models.Tenant, user *models.User, in upload) error {
				_, err := tags.Push(ctx, tenant, user, []CloudMediaTagUpsert{{ID: "same", Name: in.text, UpdatedAt: start, Version: in.version, Deleted: in.deleted}})
				return err
			},
			func(user *models.User) (int, error) {
				items, err := tags.ListMediaTagsByUserAndSince(ctx, user, time.Time{})
				return len(items), err
			}},
	} {
		t.Run(kind.name, func(t *testing.T) {
			push := func(tenant *models.Tenant, user *models.User, in upload) {
				t.Helper()
				if err := kind.push(tenant, user, in); err != nil {
					t.Fatal(err)
				}
			}
			// want checks the stored text of the user in the workspace, the number of rows and of visible records.
			want := func(tenant *models.Tenant, user *models.User, text string, rows, visible int) {
				t.Helper()
				var texts []string
				if err := db.Table(kind.table).Where("tenant_id = ? AND user_id = ? AND "+kind.idColumn+" = ?", tenant.ID, user.ID, "same").Pluck(kind.column, &texts).Error; err != nil {
					t.Fatal(err)
				}
				if len(texts) != rows || (rows == 1 && texts[0] != text) {
					t.Fatalf("user %d: stored %q, want %d of %q", user.ID, texts, rows, text)
				}
				if n, err := kind.visible(user); err != nil || n != visible {
					t.Fatalf("user %d: %d visible records, want %d, %v", user.ID, n, visible, err)
				}
			}

			push(&home, &first, upload{text: "first", version: 1})
			push(&home, &second, upload{text: "second", version: 1})
			want(&home, &first, "first", 1, 1)
			want(&home, &second, "second", 1, 1)

			push(&home, &second, upload{text: "second changed", version: 2})
			want(&home, &first, "first", 1, 1)
			want(&home, &second, "second changed", 1, 1)

			// A deletion hides only the own record. Sent twice, it adds no second row.
			push(&home, &second, upload{text: "second changed", version: 3, deleted: true})
			push(&home, &second, upload{text: "second changed", version: 3, deleted: true})
			want(&home, &first, "first", 1, 1)
			want(&home, &second, "second changed", 1, 0)

			push(&home, &second, upload{text: "second again", version: 4})
			if kind.name == "media" { // only comes back after its file was uploaded again
				want(&home, &second, "second changed", 1, 0)
			} else {
				want(&home, &second, "second again", 1, 1)
			}

			// After a move the seat starts a new record in the new workspace. The old one stays,
			// but the media library shows only the current workspace.
			records := 2
			if kind.name == "media" {
				records = 1
			}
			moved := first
			moved.TenantID = next.ID
			push(&next, &moved, upload{text: "after the move", version: 2})
			want(&home, &moved, "first", 1, records)
			want(&next, &moved, "after the move", 1, records)
		})
	}

	// The campaign ID is unique in the whole table: the second seat gets an error, not the record.
	t.Run("campaigns", func(t *testing.T) {
		campaigns := NewCloudCampaignService(repositories.NewCloudCampaignRepository(db))
		push := func(user *models.User, name string, version uint) string {
			t.Helper()
			result, err := campaigns.PushByUser(ctx, user, []CloudCampaignUpsert{{ID: "same", Name: name, Status: "draft", UpdatedAt: start, Version: version}})
			if err != nil {
				t.Fatal(err)
			}
			return result["same"]
		}
		if got := push(&first, "first", 1); got != "ok" {
			t.Fatal(got)
		}
		if got := push(&second, "second", 2); got != "conflict" {
			t.Fatal(got)
		}
		if got := push(&first, "first changed", 2); got != "ok" {
			t.Fatal(got)
		}
		// The rest of the upload goes on.
		result, err := campaigns.PushByUser(ctx, &second, []CloudCampaignUpsert{
			{ID: "same", Name: "second", Status: "draft", UpdatedAt: start}, {ID: "other", Name: "other", Status: "draft", UpdatedAt: start}})
		if err != nil || result["same"] != "conflict" || result["other"] != "ok" {
			t.Fatal(result, err)
		}
		if _, err := campaigns.CreateByUser(ctx, &second, CloudCampaignDTO{ID: "same", Name: "second", Status: "draft"}); !errors.Is(err, ErrCampaignIDUsed) {
			t.Fatal(err)
		}
		var stored []models.CloudCampaign
		if err := db.Where("campaign_id = ?", "same").Find(&stored).Error; err != nil || len(stored) != 1 || stored[0].UserID != first.ID || stored[0].Name != "first changed" {
			t.Fatalf("stored %+v, %v", stored, err)
		}
	})
}
