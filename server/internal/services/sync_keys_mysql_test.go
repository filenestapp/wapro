package services

import (
	"context"
	"slices"
	"testing"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

const syncKeysMigration = "20261224_004_sync_record_user_keys_mysql.sql"

var syncKeyTables = []struct{ table, id, old, key string }{
	{"cloud_messages", "message_id", "idx_message_tenant", "uq_cloud_messages_user_message"},
	{"cloud_knowledge_entries", "entry_id", "idx_knowledge_tenant", "uq_cloud_knowledge_entries_user_entry"},
	{"cloud_todos", "todo_id", "idx_todo_tenant", "uq_cloud_todos_user_todo"},
	{"cloud_custom_tags", "tag_id", "idx_tag_tenant", "uq_cloud_custom_tags_user_tag"},
}

// uniqueKeys lists the unique indexes of a table with their columns.
func uniqueKeys(t *testing.T, db *gorm.DB, table string) []string {
	t.Helper()
	var keys []string
	if err := db.Raw(`SELECT CONCAT(INDEX_NAME, ' ', GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX)) FROM information_schema.STATISTICS
		WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
		GROUP BY INDEX_NAME ORDER BY INDEX_NAME`, table).Scan(&keys).Error; err != nil {
		t.Fatal(err)
	}
	return keys
}

// createSyncKeyTables creates the tables of the baseline with the keys of the migration.
func createSyncKeyTables(t *testing.T, db *gorm.DB) {
	t.Helper()
	for _, kind := range syncKeyTables {
		createBaselineTables(t, db, kind.table)
	}
	if err := applyMigration(t, db, syncKeysMigration); err != nil {
		t.Fatal(err)
	}
}

func TestSyncKeysMigrationMySQL(t *testing.T) {
	db := newSeatDatabase(t)
	exec := func(sql string, values ...any) {
		t.Helper()
		if err := db.Exec(sql, values...).Error; err != nil {
			t.Fatal(sql, err)
		}
	}
	migrate := func() {
		t.Helper()
		if err := applyMigration(t, db, syncKeysMigration); err != nil {
			t.Fatal(err)
		}
		for _, kind := range syncKeyTables {
			if got := uniqueKeys(t, db, kind.table); !slices.Equal(got, []string{kind.key + " user_id," + kind.id}) {
				t.Fatalf("%s has the keys %v", kind.table, got)
			}
		}
	}
	for _, kind := range syncKeyTables {
		createBaselineTables(t, db, kind.table)
		exec("INSERT INTO " + kind.table + " (user_id, " + kind.id + ", is_deleted) VALUES (1, 'a', 0), (1, 'b', 1), (2, 'c', 0)")
	}

	// The second run finds nothing to do, and the models describe the same indexes.
	migrate()
	migrate()
	if err := db.AutoMigrate(&models.CloudMessage{}, &models.CloudKnowledgeEntry{}, &models.CloudTodo{}, &models.CloudCustomTag{}); err != nil {
		t.Fatal(err)
	}
	migrate()
	for _, kind := range syncKeyTables {
		exec("INSERT INTO " + kind.table + " (user_id, " + kind.id + ") VALUES (2, 'a')")
		if err := db.Exec("INSERT INTO " + kind.table + " (user_id, " + kind.id + ") VALUES (1, 'b')").Error; !repositories.IsDuplicateKey(err) {
			t.Fatalf("%s stored an ID of the user twice: %v", kind.table, err)
		}
		var rows int64
		if err := db.Table(kind.table).Count(&rows).Error; err != nil || rows != 4 {
			t.Fatalf("%s has %d rows, %v", kind.table, rows, err)
		}
	}

	// A run that stopped half way: the first table is done, the second has both keys, the others have the old one.
	exec("DELETE FROM cloud_knowledge_entries WHERE user_id = 2 AND entry_id = 'a'")
	exec("ALTER TABLE cloud_knowledge_entries ADD UNIQUE KEY idx_knowledge_tenant (entry_id)")
	for _, kind := range syncKeyTables[2:] {
		exec("DELETE FROM " + kind.table + " WHERE user_id = 2 AND " + kind.id + " = 'a'")
		exec("ALTER TABLE " + kind.table + " DROP KEY " + kind.key + ", ADD UNIQUE KEY " + kind.old + " (" + kind.id + ")")
	}
	migrate()

	// Without any key a user can have an ID twice. The run stops and changes nothing.
	exec("ALTER TABLE cloud_messages DROP KEY uq_cloud_messages_user_message")
	exec("INSERT INTO cloud_messages (user_id, message_id) VALUES (1, 'a')")
	if err := applyMigration(t, db, syncKeysMigration); !repositories.IsDuplicateKey(err) {
		t.Fatalf("the run went on: %v", err)
	}
	if got := uniqueKeys(t, db, "cloud_messages"); len(got) != 0 {
		t.Fatalf("keys %v", got)
	}
}

// Entries of the shared configuration have the same ID on every seat.
func TestSharedEntriesSyncForEverySeatMySQL(t *testing.T) {
	db := newSeatDatabase(t)
	createSyncKeyTables(t, db)
	tenant := models.Tenant{Code: "home", ExternalID: "home", IsActive: true}
	createCredentialFixtures(t, db, &tenant)
	first := models.User{TenantID: tenant.ID, ExternalID: "6580000001@c.us", Status: "active"}
	second := models.User{TenantID: tenant.ID, ExternalID: "6580000002@c.us", Status: "active"}
	createCredentialFixtures(t, db, &first, &second)

	ctx, start := context.Background(), time.Now().UTC().Truncate(time.Second)
	messages := NewCloudMessageService(repositories.NewCloudMessageRepository(db))
	knowledge := NewCloudKnowledgeService(repositories.NewCloudKnowledgeRepository(db))
	todos := NewCloudTodoService(repositories.NewCloudTodoRepository(db))
	tags := NewCloudCustomTagService(repositories.NewCloudCustomTagRepository(db))

	for _, kind := range []struct {
		name, table, column, id string
		push                    func(user *models.User, ids []string, text string, version uint, deleted bool) error
	}{
		{"templates", "cloud_messages", "content", "message_id", func(user *models.User, ids []string, text string, version uint, deleted bool) error {
			var in []CloudMessageUpsert
			for _, id := range ids {
				in = append(in, CloudMessageUpsert{ID: id, Payload: map[string]any{"template": "t", "content": text}, UpdatedAt: start, Version: version, Deleted: deleted})
			}
			_, err := messages.PushByUser(ctx, user, in)
			return err
		}},
		{"knowledge", "cloud_knowledge_entries", "answer", "entry_id", func(user *models.User, ids []string, text string, version uint, deleted bool) error {
			var in []CloudKnowledgeUpsert
			for _, id := range ids {
				in = append(in, CloudKnowledgeUpsert{ID: id, Payload: map[string]any{"title": "t", "answer": text}, UpdatedAt: start, Version: version, Deleted: deleted})
			}
			_, err := knowledge.PushByUser(ctx, user, in)
			return err
		}},
		{"to-dos", "cloud_todos", "title", "todo_id", func(user *models.User, ids []string, text string, version uint, deleted bool) error {
			var in []CloudTodoUpsert
			for _, id := range ids {
				in = append(in, CloudTodoUpsert{ID: id, Payload: map[string]any{"title": text}, UpdatedAt: start, Version: version, Deleted: deleted})
			}
			_, err := todos.PushByUser(ctx, user, in)
			return err
		}},
		{"custom tags", "cloud_custom_tags", "name", "tag_id", func(user *models.User, ids []string, text string, version uint, deleted bool) error {
			var in []CloudCustomTagDTO
			for _, id := range ids {
				in = append(in, CloudCustomTagDTO{ID: id, Name: text, UpdatedAt: start.Add(time.Duration(version) * time.Second), Version: version, IsDeleted: deleted})
			}
			_, err := tags.Sync(ctx, user, in)
			return err
		}},
	} {
		t.Run(kind.name, func(t *testing.T) {
			push := func(user *models.User, ids []string, text string, version uint, deleted bool) {
				t.Helper()
				if err := kind.push(user, ids, text, version, deleted); err != nil {
					t.Fatal(err)
				}
			}
			want := func(user *models.User, want ...string) {
				t.Helper()
				var got []string
				if err := db.Table(kind.table).Where("user_id = ?", user.ID).Order(kind.id).Pluck("CONCAT("+kind.id+", ':', "+kind.column+", IF(is_deleted, ' deleted', ''))", &got).Error; err != nil {
					t.Fatal(err)
				}
				if !slices.Equal(got, want) {
					t.Fatalf("user %d has %v, want %v", user.ID, got, want)
				}
			}
			push(&first, []string{"shared"}, "first", 1, false)
			// The shared entry comes first, and the own one after it is stored too.
			push(&second, []string{"shared", "zown"}, "second", 1, false)
			want(&first, "shared:first")
			want(&second, "shared:second", "zown:second")

			push(&second, []string{"shared"}, "changed", 2, false)
			want(&first, "shared:first")
			want(&second, "shared:changed", "zown:second")

			push(&first, []string{"shared"}, "first", 2, true)
			want(&first, "shared:first deleted")
			want(&second, "shared:changed", "zown:second")
		})
	}
}
