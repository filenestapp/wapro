package db

import (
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
	tables := []string{"tenants", "users", "cloud_messages", "settings", "cloud_knowledge_entries", "cloud_time_based_replies"}
	counts := func() (out [6]int64) {
		t.Helper()
		for i, table := range tables {
			if err := d.Table(table).Count(&out[i]).Error; err != nil {
				t.Fatal(err)
			}
		}
		return out
	}
	expect := func(step string, want [6]int64) {
		t.Helper()
		if got := counts(); got != want {
			t.Fatalf("%s: rows in %v = %v, want %v", step, tables, got, want)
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
	customer := [6]int64{1, 1, 1, 1, 1, 1}
	seeded := [6]int64{2, 2, 3, 7, 3, 1}

	if err := ClearSeedData(d); err != nil {
		t.Fatalf("clear without seed data: %v", err)
	}
	expect("clear without seed data", customer)

	exec("CREATE TRIGGER fail_seed BEFORE INSERT ON cloud_knowledge_entries" + fail)
	if err := SeedData(d); err == nil || !strings.Contains(err.Error(), "injected") {
		t.Fatalf("expected the injected failure, got %v", err)
	}
	expect("failed seed", customer)
	exec("DROP TRIGGER fail_seed")
	for range 2 {
		if err := SeedData(d); err != nil {
			t.Fatal(err)
		}
		expect("seed", seeded)
	}

	exec("CREATE TRIGGER fail_clear BEFORE DELETE ON tenants" + fail)
	if err := ClearSeedData(d); err == nil || !strings.Contains(err.Error(), "injected") {
		t.Fatalf("expected the injected failure, got %v", err)
	}
	expect("failed clear", seeded)
	exec("DROP TRIGGER fail_clear")

	// An administrator of the default workspace would lose its workspace.
	exec("INSERT INTO admin_users (tenant_id, username, email, password_hash) SELECT id, 'a', 'a@example.test', 'x' FROM tenants WHERE external_id = 'default-tenant'")
	if err := ClearSeedData(d); err == nil || !strings.Contains(err.Error(), "admin_users") {
		t.Fatalf("expected a refusal, got %v", err)
	}
	expect("refused clear", seeded)
	exec("DELETE FROM admin_users")

	for range 2 {
		if err := ClearSeedData(d); err != nil {
			t.Fatal(err)
		}
		expect("clear", customer)
	}
	if err := SeedData(d); err != nil {
		t.Fatalf("seed after clear: %v", err)
	}
	expect("seed after clear", seeded)

	// The old command stopped after the templates. A new run adds the rest.
	exec("DELETE FROM settings WHERE tenant_id <> 500")
	exec("DELETE FROM cloud_knowledge_entries WHERE tenant_id <> 500")
	if err := SeedData(d); err != nil {
		t.Fatal(err)
	}
	expect("completed seed", seeded)
}
