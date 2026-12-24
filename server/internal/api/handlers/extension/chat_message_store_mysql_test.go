package extension

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"sync"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
	"gorm.io/gorm"
)

// chatMessageTestDB has the two message tables of the SQL baseline, without later migrations.
func chatMessageTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db := contactTestDB(t)
	baseline, err := os.ReadFile("../../../../migrations/000001_baseline_current_schema_mysql.sql")
	if err != nil {
		t.Fatal(err)
	}
	tables := regexp.MustCompile("(?s)CREATE TABLE IF NOT EXISTS `cloud_chat_message(?:s|_user_states)` .*?;\n").FindAllString(string(baseline), -1)
	if len(tables) != 2 {
		t.Fatalf("found %d message tables in the baseline", len(tables))
	}
	for _, table := range tables {
		if err := db.Exec(table).Error; err != nil {
			t.Fatal(err)
		}
	}
	return db
}

func migrateChatMessages(t *testing.T, db *gorm.DB) error {
	t.Helper()
	return runChatMigration(t, db, "20261223_001_chat_message_owner_identity_mysql.sql")
}

func runChatMigration(t *testing.T, db *gorm.DB, name string) error {
	t.Helper()
	sql, err := os.ReadFile("../../../../migrations/" + name)
	if err != nil {
		t.Fatal(err)
	}
	// Session variables need one connection.
	return db.Connection(func(db *gorm.DB) error { return db.Exec(string(sql)).Error })
}

// pushChatMessages sends one sync request and returns its status and its result for each message.
func pushChatMessages(t *testing.T, db *gorm.DB, tenant, user uint, messages ...string) (int, map[string]string) {
	t.Helper()
	service := services.NewCloudChatMessageService(repositories.NewCloudChatMessageRepository(db))
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Set(string(middleware.UserContextKey), &models.User{BaseModel: models.BaseModel{ID: user}, TenantID: tenant})
	c.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"messages":[`+strings.Join(messages, ",")+`]}`))
	NewChatMessageSyncHandler(service, i18n.NewManager("en")).PushByUser(c)
	var reply struct {
		Data map[string]string `json:"data"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &reply); err != nil {
		t.Errorf("%v: %s", err, recorder.Body)
	}
	return recorder.Code, reply.Data
}

func chatMessage(id, chat, body string) string {
	return fmt.Sprintf(`{"id":%q,"chatId":%q,"body":%q,"timestamp":1000,"type":"chat"}`, id, chat, body)
}

func countRows(t *testing.T, db *gorm.DB, query string) int {
	t.Helper()
	var n int
	if err := db.Raw("SELECT COUNT(*) FROM " + query).Scan(&n).Error; err != nil {
		t.Fatal(err)
	}
	return n
}

func TestChatMessageOwnerMigrationMySQL(t *testing.T) {
	for name, oldKey := range map[string]string{
		"baseline": "",
		"GORM":     "ALTER TABLE cloud_chat_messages DROP INDEX idx_chat_message_unique, ADD UNIQUE INDEX idx_chat_message_unique (tenant_id, user_id, message_id)",
	} {
		t.Run(name, func(t *testing.T) {
			db := chatMessageTestDB(t)
			exec := func(q string) error { return db.Exec(q).Error }
			if oldKey != "" {
				if err := exec(oldKey); err != nil {
					t.Fatal(err)
				}
			}
			insert := "INSERT INTO cloud_chat_messages (tenant_id, user_id, message_id, chat_id) VALUES "
			if err := exec(insert + "(1,1,'g','x@g.us'),(1,1,'p','a@c.us'),(1,NULL,'n',NULL)"); err != nil {
				t.Fatal(err)
			}
			for range 2 {
				if err := migrateChatMessages(t, db); err != nil {
					t.Fatal(err)
				}
			}
			if n := countRows(t, db, "cloud_chat_messages"); n != 3 {
				t.Fatalf("%d rows left", n)
			}
			if err := exec(insert + "(2,3,'g','x@g.us'),(2,3,'p','a@c.us'),(1,2,'p','a@c.us')"); err != nil {
				t.Fatalf("another owner was refused: %v", err)
			}
			for _, row := range []string{"(1,2,'g','x@g.us')", "(1,1,'p','a@c.us')"} {
				if exec(insert+row) == nil {
					t.Errorf("stored %s twice", row)
				}
			}
			if n := countRows(t, db, "information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME = 'idx_chat_message_unique'"); n != 0 {
				t.Error("the old key is still there")
			}
		})
	}
}

func TestChatMessageOwnerMigrationKeepsKeyOnDuplicatesMySQL(t *testing.T) {
	db := chatMessageTestDB(t)
	for _, q := range []string{
		"ALTER TABLE cloud_chat_messages DROP INDEX idx_chat_message_unique, ADD UNIQUE INDEX idx_chat_message_unique (tenant_id, user_id, message_id)",
		"INSERT INTO cloud_chat_messages (tenant_id, user_id, message_id, chat_id) VALUES (1,1,'g','x@g.us'),(1,2,'g','x@g.us')",
	} {
		if err := db.Exec(q).Error; err != nil {
			t.Fatal(err)
		}
	}
	if migrateChatMessages(t, db) == nil {
		t.Fatal("a group message stored twice in one tenant passed")
	}
	if n := countRows(t, db, "information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME = 'idx_chat_message_unique'"); n != 3 {
		t.Error("the old key is gone")
	}
}

// The migration can stop between its statements. Running it again finishes it.
func TestChatMessageOwnerMigrationResumesMySQL(t *testing.T) {
	sql, err := os.ReadFile("../../../../migrations/20261223_001_chat_message_owner_identity_mysql.sql")
	if err != nil {
		t.Fatal(err)
	}
	steps := strings.SplitAfter(string(sql), "DEALLOCATE PREPARE stmt;")
	for done := 1; done <= 2; done++ {
		db := chatMessageTestDB(t)
		if err := db.Connection(func(db *gorm.DB) error { return db.Exec(strings.Join(steps[:done], "")).Error }); err != nil {
			t.Fatal(err)
		}
		if err := migrateChatMessages(t, db); err != nil {
			t.Fatalf("after %d steps: %v", done, err)
		}
		indexes := "information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND SEQ_IN_INDEX = 1 AND INDEX_NAME IN ('uq_chat_message_owner', 'idx_chat_message_message_id', 'idx_chat_message_user_chat_time', 'idx_chat_message_user_state_user_chat_time')"
		if n := countRows(t, db, indexes); n != 4 {
			t.Errorf("after %d steps: %d of 4 indexes", done, n)
		}
		if n := countRows(t, db, "information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME = 'idx_chat_message_unique'"); n != 0 {
			t.Errorf("after %d steps: the old key is still there", done)
		}
	}
}

// Looking up the last message of a chat must not read all messages of the user.
func TestChatListUsesIndexesMySQL(t *testing.T) {
	db := chatMessageTestDB(t)
	if err := migrateChatMessages(t, db); err != nil {
		t.Fatal(err)
	}
	var messages []string
	for i := range 300 {
		messages = append(messages, chatMessage(fmt.Sprintf("p%d", i), fmt.Sprintf("%d@c.us", i%30), "x"),
			chatMessage(fmt.Sprintf("g%d", i), fmt.Sprintf("%d@g.us", i%30), "x"))
	}
	for user := range uint(4) {
		pushChatMessages(t, db, user+1, user+1, messages...)
	}
	if err := db.Exec("ANALYZE TABLE cloud_chat_messages, cloud_chat_message_user_states").Error; err != nil {
		t.Fatal(err)
	}
	// The statements that the repository really sends.
	var queries []string
	if err := db.Callback().Row().After("gorm:row").Register("test:capture", func(tx *gorm.DB) {
		queries = append(queries, tx.Dialector.Explain(tx.Statement.SQL.String(), tx.Statement.Vars...))
	}); err != nil {
		t.Fatal(err)
	}
	items, total, err := repositories.NewCloudChatMessageRepository(db).GetChatListByUserID(t.Context(), 1, 100, 0)
	if err != nil || len(items) != 60 || total != 60 || len(queries) != 2 {
		t.Fatalf("%d chats, %d queries, %v", len(items), len(queries), err)
	}
	for i, index := range []string{"idx_chat_message_user_chat_time", "idx_chat_message_user_state_user_chat_time"} {
		var plan []struct {
			Table string
			Key   string
		}
		if err := db.Raw("EXPLAIN " + queries[i]).Scan(&plan).Error; err != nil {
			t.Fatal(err)
		}
		table, found := []string{"m2", "s2"}[i], false
		for _, step := range plan {
			if step.Table == table {
				found = true
				if step.Key != index {
					t.Errorf("%s uses %q, want %s", table, step.Key, index)
				}
			}
		}
		if !found {
			t.Errorf("no %s in the plan %v", table, plan)
		}
	}
}

// A page has the newest messages first, without deleted ones and those of other users and chats.
func TestChatMessagePagesMySQL(t *testing.T) {
	db := chatMessageTestDB(t)
	if err := migrateChatMessages(t, db); err != nil {
		t.Fatal(err)
	}
	service := services.NewCloudChatMessageService(repositories.NewCloudChatMessageRepository(db))
	for _, chat := range []string{"1@c.us", "1@g.us"} {
		t.Run(chat, func(t *testing.T) {
			message := func(name string, second int, extra string) string {
				return fmt.Sprintf(`{"id":%q,"chatId":%q,"body":"长","type":"chat","timestamp":%d%s}`, name+chat, chat, second, extra)
			}
			// d and e have the same second. The one that was stored last counts as newer.
			pushChatMessages(t, db, 1, 1, message("c", 30, ""), message("a", 10, ""), message("b", 20, ""),
				message("d", 40, ""), message("e", 40, ""), message("x", 50, `,"deleted":true`))
			pushChatMessages(t, db, 1, 2, message("other", 60, ""))
			pushChatMessages(t, db, 1, 1, chatMessage("elsewhere"+chat, "2"+chat, "x"))

			user := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1}
			for _, page := range []struct {
				number     int
				start, end int64
				total      int64
				want       string
			}{{1, 0, 0, 5, "ed"}, {2, 0, 0, 5, "cb"}, {3, 0, 0, 5, "a"}, {4, 0, 0, 5, ""}, {1, 20, 30, 2, "cb"}} {
				messages, total, err := service.GetByChatIDByUser(t.Context(), user, chat, page.number, 2, page.start, page.end)
				got := ""
				for _, message := range messages {
					got += strings.TrimSuffix(message.ID, chat)
				}
				if err != nil || total != page.total || got != page.want {
					t.Errorf("%+v: got %q of %d, error %v", page, got, total, err)
				}
			}
		})
	}
}

func TestChatMessageUnchangedNotWrittenMySQL(t *testing.T) {
	db := chatMessageTestDB(t)
	if err := migrateChatMessages(t, db); err != nil {
		t.Fatal(err)
	}
	old := "updated_at = '2020-01-01' AND data_updated_at = '2020-01-01'"
	batch := []string{chatMessage("p1", "a@c.us", "hello"), chatMessage("g1", "x@g.us", "hello")}
	pushChatMessages(t, db, 1, 1, batch...)
	if err := db.Exec("UPDATE cloud_chat_messages SET updated_at = '2020-01-01', data_updated_at = '2020-01-01'").Error; err != nil {
		t.Fatal(err)
	}
	if _, results := pushChatMessages(t, db, 1, 1, batch...); results["p1"] != "ok" || results["g1"] != "ok" {
		t.Errorf("results %v", results)
	}
	if n := countRows(t, db, "cloud_chat_messages WHERE "+old); n != 2 {
		t.Errorf("%d of 2 unchanged messages left alone", n)
	}
	pushChatMessages(t, db, 1, 1, chatMessage("p1", "a@c.us", "edited"), batch[1])
	if n := countRows(t, db, "cloud_chat_messages WHERE message_id = 'g1' AND "+old); n != 1 {
		t.Error("an edit of another message wrote this one")
	}
	if n := countRows(t, db, "cloud_chat_messages WHERE message_id = 'p1' AND body = 'edited' AND NOT ("+old+")"); n != 1 {
		t.Error("the edit was not written")
	}
}

// A private message never reaches the row of another user, whatever the schema or the spelling.
func TestChatMessageOtherUserMySQL(t *testing.T) {
	for _, migrated := range []bool{false, true} {
		t.Run(fmt.Sprintf("migrated=%v", migrated), func(t *testing.T) {
			db := chatMessageTestDB(t)
			if migrated {
				if err := migrateChatMessages(t, db); err != nil {
					t.Fatal(err)
				}
			}
			pushChatMessages(t, db, 1, 1, chatMessage("p1", "a@c.us", "mine"), chatMessage("g1", "x@G.US", "group"))
			_, results := pushChatMessages(t, db, 1, 2, chatMessage("p1", "a@c.us", "other"), chatMessage("g1", "x@g.us", "group"))
			want := "upsert failed: try again later" // The old key has room for one owner.
			if migrated {
				want = "ok"
			}
			if results["p1"] != want || results["g1"] != "ok" {
				t.Errorf("results %v", results)
			}
			pushChatMessages(t, db, 1, 2, chatMessage("p1", "a@G.US", "other"))
			// Private rows as an older server stored them.
			if err := db.Exec("INSERT INTO cloud_chat_messages (tenant_id, user_id, message_id, chat_id, body) VALUES (1,1,'old1','a@G.US','mine'),(1,1,'old2','a@ĝ.us','mine')").Error; err != nil {
				t.Fatal(err)
			}
			_, results = pushChatMessages(t, db, 1, 2, chatMessage("old1", "a@g.us", "other"), chatMessage("old2", "a@g.us", "other"))
			if results["old1"] != want || results["old2"] != want {
				t.Errorf("results %v", results)
			}
			if n := countRows(t, db, "cloud_chat_messages WHERE message_id IN ('old1', 'old2') AND user_id = 1 AND body = 'mine'"); n != 2 {
				t.Error("another user changed an older private message")
			}
			// The same through the way that stores one message after another: "long" spoils the batch.
			_, results = pushChatMessages(t, db, 1, 2, chatMessage("old1", "a@g.us", "again"), chatMessage("old2", "a@g.us", "again"),
				chatMessage("long", "a@c.us", strings.Repeat("x", 70000)))
			if results["old1"] != want || results["old2"] != want {
				t.Errorf("one by one: results %v", results)
			}
			if n := countRows(t, db, "cloud_chat_messages WHERE message_id IN ('old1', 'old2') AND user_id = 1 AND body = 'mine'"); n != 2 {
				t.Error("one by one: another user changed an older private message")
			}
			// A private message with the ID of a group message leaves the row of the group alone.
			pushChatMessages(t, db, 1, 1, chatMessage("same", "x@g.us", "group"))
			_, results = pushChatMessages(t, db, 1, 1, chatMessage("same", "a@c.us", "private"), chatMessage("long", "a@c.us", strings.Repeat("x", 70000)))
			if results["same"] != want {
				t.Errorf("same ID: results %v", results)
			}
			if n := countRows(t, db, "cloud_chat_messages WHERE message_id = 'same' AND chat_id = 'x@g.us' AND body = 'group'"); n != 1 {
				t.Error("a private message changed a group message")
			}
			if n := countRows(t, db, "cloud_chat_messages WHERE message_id = 'p1' AND user_id = 1 AND body = 'mine' AND chat_id = 'a@c.us'"); n != 1 {
				t.Error("another user changed a private message")
			}
			if n := countRows(t, db, "cloud_chat_messages WHERE message_id = 'g1' AND BINARY chat_id = 'x@g.us'"); n != 1 {
				t.Errorf("%d rows for one group message", n)
			}
		})
	}
}

// The migration goes first. Should the server be there earlier, it must still store what the old key allows.
func TestChatMessagePushMySQL(t *testing.T) {
	for _, migrated := range []bool{false, true} {
		t.Run(fmt.Sprintf("migrated=%v", migrated), func(t *testing.T) {
			db := chatMessageTestDB(t)
			if migrated {
				if err := migrateChatMessages(t, db); err != nil {
					t.Fatal(err)
				}
			}
			expect := func(want map[string]string, tenant, user uint, messages ...string) {
				t.Helper()
				status, got := pushChatMessages(t, db, tenant, user, messages...)
				if status != http.StatusOK || len(got) != len(want) {
					t.Fatalf("status %d, results %v, want %v", status, got, want)
				}
				for id, prefix := range want {
					if !strings.HasPrefix(got[id], prefix) {
						t.Errorf("%s: %q, want %q", id, got[id], prefix)
					}
				}
			}
			body := func(tenant, user uint, id string) string {
				t.Helper()
				var text string
				if err := db.Raw("SELECT body FROM cloud_chat_messages WHERE tenant_id = ? AND user_id = ? AND message_id = ?", tenant, user, id).Scan(&text).Error; err != nil {
					t.Fatal(err)
				}
				return text
			}

			expect(map[string]string{}, 1, 1)
			expect(map[string]string{"p1": "ok", "g1": "ok"}, 1, 1, chatMessage("p1", "a@c.us", "first"), chatMessage("g1", "x@g.us", "hello"))
			// An edit, a deletion, a new message, and a repeated one of which the last copy counts.
			expect(map[string]string{"p1": "ok", "g1": "deleted", "p2": "ok"}, 1, 1,
				chatMessage("p1", "a@c.us", "edited"), strings.Replace(chatMessage("g1", "x@g.us", "hello"), "{", `{"deleted":true,`, 1),
				chatMessage("p2", "a@c.us", "old copy"), chatMessage("p2", "a@c.us", "new copy"))
			if body(1, 1, "p1") != "edited" || body(1, 1, "p2") != "new copy" {
				t.Error("the last copy was not stored")
			}

			// Messages that cannot be stored fail alone, before and inside the database.
			expect(map[string]string{"ok1": "ok", "#1": "invalid payload: missing message id",
				"bad": "invalid payload: a field has the wrong type", "long": "invalid payload: a value is too long"}, 1, 1,
				chatMessage("ok1", "a@c.us", "x"), chatMessage("", "a@c.us", "no ID"), `{"id":"bad","chatId":7}`,
				chatMessage("long", "a@c.us", strings.Repeat("x", 70000)))
			if body(1, 1, "ok1") != "x" {
				t.Error("a bad message stopped a good one")
			}

			// A second member shares the group message and has a state of their own.
			expect(map[string]string{"g2": "ok"}, 1, 1, chatMessage("g2", "x@g.us", "shared"))
			expect(map[string]string{"g2": "ok"}, 1, 2, chatMessage("g2", "x@g.us", "shared"))
			if n := countRows(t, db, "cloud_chat_messages WHERE message_id = 'g2'"); n != 1 {
				t.Errorf("%d rows for one group message", n)
			}
			if n := countRows(t, db, "cloud_chat_message_user_states WHERE message_id = 'g2'"); n != 2 {
				t.Errorf("%d states for two members", n)
			}

			if !migrated {
				return
			}
			expect(map[string]string{"g2": "ok", "p1": "ok"}, 2, 3, chatMessage("g2", "x@g.us", "tenant 2"), chatMessage("p1", "a@c.us", "tenant 2"))
			expect(map[string]string{"p1": "ok"}, 1, 2, chatMessage("p1", "a@c.us", "user 2"))
			if body(1, 1, "g2") != "shared" || body(1, 1, "p1") != "edited" || body(1, 2, "p1") != "user 2" || body(2, 3, "p1") != "tenant 2" {
				t.Error("owners overwrite each other")
			}
		})
	}
}

// The older limit of a body is 65,535 bytes.
func TestChatMessageLongBodyMySQL(t *testing.T) {
	db := chatMessageTestDB(t)
	if err := migrateChatMessages(t, db); err != nil {
		t.Fatal(err)
	}
	pushChatMessages(t, db, 1, 1, chatMessage("old", "a@c.us", "héllo 😀"))
	if err := db.Exec("ALTER TABLE cloud_chat_messages MODIFY body TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin").Error; err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := runChatMigration(t, db, "20261223_002_chat_message_body_mediumtext_mysql.sql"); err != nil {
			t.Fatal(err)
		}
	}
	if n := countRows(t, db, "information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cloud_chat_messages' AND COLUMN_NAME = 'body' AND DATA_TYPE = 'mediumtext' AND COLLATION_NAME = 'utf8mb4_bin' AND IS_NULLABLE = 'YES'"); n != 1 {
		t.Error("the column has the wrong type, collation or null setting")
	}

	// WhatsApp allows 65,536 characters, here of 3 and 4 bytes.
	long := strings.Repeat("长", 65535) + "😀"
	_, results := pushChatMessages(t, db, 1, 1, chatMessage("p1", "a@c.us", long), chatMessage("g1", "x@g.us", long),
		strings.Replace(chatMessage("bad", "a@c.us", "x"), `"type":"chat"`, `"type":"`+strings.Repeat("x", 40)+`"`, 1),
		chatMessage("p2", "a@c.us", "short"))
	if results["p1"] != "ok" || results["g1"] != "ok" || results["p2"] != "ok" || results["bad"] != "invalid payload: a value is too long" {
		t.Errorf("results %v", results)
	}
	repo := repositories.NewCloudChatMessageRepository(db)
	for id, want := range map[string]string{"old": "héllo 😀", "p1": long, "g1": long} {
		message, err := repo.FindByUserIDAndMessageID(t.Context(), 1, id)
		if err != nil || message == nil || message.Body != want {
			t.Errorf("%s was not read back unchanged: %v", id, err)
		}
	}
}

// Members of one group upload the same messages at the same time, in different orders.
func TestChatMessageConcurrentGroupPushMySQL(t *testing.T) {
	db := chatMessageTestDB(t)
	if err := migrateChatMessages(t, db); err != nil {
		t.Fatal(err)
	}
	const members, count = 8, 60
	var wg sync.WaitGroup
	for member := range members {
		wg.Go(func() {
			var messages []string
			for i := range count {
				messages = append(messages, chatMessage(fmt.Sprintf("g%d", (i*7+member*13)%count), "x@g.us", "hello"))
			}
			status, results := pushChatMessages(t, db, 1, uint(member+1), messages...)
			if status != http.StatusOK || len(results) != count {
				t.Errorf("status %d, %d results", status, len(results))
			}
			for id, result := range results {
				if result != "ok" {
					t.Errorf("%s: %s", id, result)
				}
			}
		})
	}
	wg.Wait()
	if n := countRows(t, db, "cloud_chat_messages"); n != count {
		t.Errorf("%d messages, want %d", n, count)
	}
	if n := countRows(t, db, "cloud_chat_message_user_states"); n != members*count {
		t.Errorf("%d states, want %d", n, members*count)
	}
}
