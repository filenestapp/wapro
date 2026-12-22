package db

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// newSchema creates a database from server/migrations.
func newSchema(t *testing.T) *gorm.DB {
	t.Helper()
	socket := os.Getenv("WAPRO_TEST_MYSQL_SOCKET")
	if socket == "" {
		t.Skip("WAPRO_TEST_MYSQL_SOCKET is not set")
	}
	const name = "wapro_seed_test"
	client := func(database, sql string) {
		t.Helper()
		cmd := exec.Command("mysql", "--no-defaults", "--no-login-paths", "--protocol=SOCKET", "--socket="+socket, "-uroot", database)
		cmd.Stdin = strings.NewReader(sql)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("mysql: %v\n%s", err, out)
		}
	}
	client("", "CREATE DATABASE "+name+" CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci")
	t.Cleanup(func() { client("", "DROP DATABASE "+name) })
	files, err := filepath.Glob("../../migrations/*.sql")
	if err != nil || len(files) == 0 {
		t.Fatalf("no SQL migrations found: %v", err)
	}
	for _, file := range files {
		sql, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		client(name, string(sql))
	}
	d, err := gorm.Open(mysql.Open("root@unix("+socket+")/"+name+"?charset=utf8mb4&parseTime=True"), &gorm.Config{Logger: logger.Discard})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if c, err := d.DB(); err == nil {
			c.Close()
		}
	})
	return d
}

func TestSeedAndClearMySQL(t *testing.T) {
	d := newSchema(t)
	exec := func(sql string) {
		t.Helper()
		if err := d.Exec(sql).Error; err != nil {
			t.Fatal(err)
		}
	}
	// state holds every column of every row that seed or clear-seed can touch.
	state := func() string {
		t.Helper()
		var all strings.Builder
		for _, table := range []string{"tenants", "users", "admin_users", "cloud_messages", "settings", "cloud_knowledge_entries",
			"cloud_time_based_replies", "cloud_todos", "user_whatsapp_roles", "whats_app_message_tasks"} {
			var rows []map[string]any
			if err := d.Table(table).Order("1").Find(&rows).Error; err != nil {
				t.Fatal(err)
			}
			fmt.Fprintln(&all, table, len(rows), rows)
		}
		return all.String()
	}
	seed := func() {
		t.Helper()
		if err := SeedData(d); err != nil {
			t.Fatal(err)
		}
	}
	count := func(table, where string) (n int64) {
		t.Helper()
		if err := d.Table(table).Where(where).Count(&n).Error; err != nil {
			t.Fatal(err)
		}
		return n
	}
	expectSeeded := func() {
		t.Helper()
		const own = "tenant_id = (SELECT id FROM tenants WHERE external_id = 'default-tenant' AND code <> '')"
		for table, want := range map[string]int64{"users": 1, "cloud_messages": 2, "settings": 6, "cloud_knowledge_entries": 2} {
			if got := count(table, own); got != want {
				t.Fatalf("%s has %d sample rows, want %d", table, got, want)
			}
		}
	}
	// refused runs an action that must fail with a text and change nothing.
	refused := func(name string, action func(*gorm.DB) error, text string) {
		t.Helper()
		before := state()
		if err := action(d); err == nil || !strings.Contains(err.Error(), text) {
			t.Fatalf("%s: got %v", name, err)
		}
		if after := state(); after != before {
			t.Fatalf("%s changed data:\n%s\nbefore:\n%s", name, after, before)
		}
	}
	const fail = " FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'injected'"

	// Rows of a customer that the old clear-seed would have deleted.
	exec("INSERT INTO tenants (id, external_id, code, name) VALUES (500, 'customer', 'customer', 'Customer')")
	exec("INSERT INTO users (id, tenant_id, external_id) VALUES (500, 500, 'default-user')")
	exec("INSERT INTO cloud_messages (tenant_id, user_id, message_id, source) VALUES (500, 500, 'own-message', 'system')")
	exec("INSERT INTO cloud_knowledge_entries (tenant_id, user_id, entry_id, source) VALUES (500, 500, 'own-entry', 'system')")
	exec("INSERT INTO settings (tenant_id, user_id, `key`, value) VALUES (500, 500, 'language', '\"en\"')")
	exec("INSERT INTO cloud_time_based_replies (tenant_id, user_id, reply_id, name) VALUES (500, 500, 'own-reply', 'Out of Office')")
	customer := state()
	if err := ClearSeedData(d); err != nil || state() != customer {
		t.Fatalf("clear without seed data: %v", err)
	}

	exec("CREATE TRIGGER fail_seed BEFORE INSERT ON cloud_knowledge_entries" + fail)
	refused("failed seed", SeedData, "injected")
	exec("DROP TRIGGER fail_seed")
	seed()
	expectSeeded()
	first := state()
	seed()
	if state() != first {
		t.Fatal("the second run changed data")
	}
	refused("clear beside a customer", ClearSeedData, "other workspaces")
	for _, table := range []string{"cloud_messages", "cloud_knowledge_entries", "settings", "cloud_time_based_replies", "users"} {
		exec("DELETE FROM " + table + " WHERE tenant_id = 500")
	}
	exec("DELETE FROM tenants WHERE id = 500")

	exec("CREATE TRIGGER fail_clear BEFORE DELETE ON tenants" + fail)
	refused("failed clear", ClearSeedData, "injected")
	exec("DROP TRIGGER fail_clear")

	const tenant, user = "(SELECT id FROM tenants)", "(SELECT id FROM users)"
	for _, other := range [][3]string{
		{"admin_users", "INSERT INTO admin_users (tenant_id, username, email, password_hash) VALUES (" + tenant + ", 'a', 'a@example.test', 'x')", ""},
		{"users", "INSERT INTO users (tenant_id, external_id) VALUES (" + tenant + ", 'second')", "external_id = 'second'"},
		{"cloud_todos", "INSERT INTO cloud_todos (tenant_id, user_id, todo_id) VALUES (" + tenant + ", " + user + ", 'todo')", ""},
		{"cloud_messages", "INSERT INTO cloud_messages (tenant_id, user_id, message_id) VALUES (" + tenant + ", " + user + ", 'own')", "message_id = 'own'"},
		{"whatsapp_roles", "INSERT INTO whatsapp_roles (id, tenant_id, name) VALUES (1, " + tenant + ", 'role')", "keep"},
		{"user_whatsapp_roles", "INSERT INTO user_whatsapp_roles (user_id, role_id) VALUES (" + user + ", 1)", ""},
		{"whats_app_message_tasks", "INSERT INTO whats_app_message_tasks (user_id, chat_id, message, status, next_retry_at) VALUES ('1', 'c', 'm', 'pending', NOW())", ""},
	} {
		table, insert, where := other[0], other[1], other[2]
		exec(insert)
		refused("clear with data in "+table, ClearSeedData, table)
		switch where {
		case "keep": // the next case needs it
		case "":
			exec("DELETE FROM " + table)
		default:
			exec("DELETE FROM " + table + " WHERE " + where)
		}
	}
	exec("DELETE FROM whatsapp_roles")

	for range 2 {
		if err := ClearSeedData(d); err != nil {
			t.Fatal(err)
		}
		for _, table := range []string{"tenants", "users", "cloud_messages", "settings", "cloud_knowledge_entries"} {
			if n := count(table, "1 = 1"); n != 0 {
				t.Fatalf("%s still has %d rows", table, n)
			}
		}
	}

	// The old command left no code and stopped after the templates. A new run adds the rest.
	seed()
	exec("UPDATE tenants SET code = ''")
	exec("DELETE FROM settings")
	exec("DELETE FROM cloud_knowledge_entries")
	seed()
	expectSeeded()

	// The same external ID on a workspace that seed did not make.
	exec("UPDATE tenants SET billing_email = 'owner@example.test'")
	refused("seed into another workspace", SeedData, "not created by seed")
	refused("clear another workspace", ClearSeedData, "not created by seed")
}
