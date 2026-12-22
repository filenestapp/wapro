package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// The command must leave the schema alone, on an empty database and on one made from server/migrations.
func TestCommandKeepsSchemaMySQL(t *testing.T) {
	socket := os.Getenv("WAPRO_TEST_MYSQL_SOCKET")
	if socket == "" {
		t.Skip("WAPRO_TEST_MYSQL_SOCKET is not set")
	}
	query := func(database, sql string) string {
		t.Helper()
		cmd := exec.Command("mysql", "--no-defaults", "--no-login-paths", "--protocol=SOCKET", "--socket="+socket, "-uroot", "-NB", database)
		cmd.Stdin = strings.NewReader(sql)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("mysql: %v\n%s", err, out)
		}
		return string(out)
	}
	const empty, existing = "wapro_migrate_empty", "wapro_migrate_existing"
	for _, name := range []string{empty, existing} {
		query("", "CREATE DATABASE "+name+" CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci")
		t.Cleanup(func() { query("", "DROP DATABASE "+name) })
	}
	files, err := filepath.Glob("../../migrations/*.sql")
	if err != nil || len(files) == 0 {
		t.Fatalf("no SQL migrations found: %v", err)
	}
	for _, file := range files {
		sql, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		query(existing, string(sql))
	}

	dir := t.TempDir()
	binary := filepath.Join(dir, "migrate")
	if out, err := exec.Command("go", "build", "-o", binary, ".").CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	run := func(database, action string) (string, error) {
		cmd := exec.Command(binary, "-action="+action)
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "DATABASE_DSN=root@unix("+socket+")/"+database+"?charset=utf8mb4&parseTime=True",
			"LOG_DIR="+dir, "ADMIN_INITIAL_PASSWORD=synthetic-pass-1")
		out, err := cmd.CombinedOutput()
		return string(out), err
	}
	schema := func(database string) string {
		return query(database, `
SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION;
SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX;
SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME, DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS
WHERE CONSTRAINT_SCHEMA = DATABASE() ORDER BY TABLE_NAME, CONSTRAINT_NAME;`)
	}

	before := schema(existing)
	if !strings.Contains(before, "uq_tenant_public_configs_tenant_id") {
		t.Fatal("the SQL files did not create the expected schema")
	}
	for _, database := range []string{empty, existing} {
		for _, action := range []string{"migrate", "migrate", "init", "reset"} {
			if out, err := run(database, action); err == nil || !strings.Contains(out, "run-migrations.sh") {
				t.Errorf("%s on %s was not refused: %v\n%s", action, database, err, out)
			}
		}
	}
	for _, action := range []string{"validate", "create-admin", "create-admin"} {
		if out, err := run(existing, action); err != nil {
			t.Errorf("%s: %v\n%s", action, err, out)
		}
	}
	if got := strings.TrimSpace(query(existing, "SELECT COUNT(*) FROM admin_users")); got != "1" {
		t.Errorf("got %s administrators, want 1", got)
	}
	if schema(empty) != "" {
		t.Error("the command created tables in an empty database")
	}
	if schema(existing) != before {
		t.Error("the command changed the schema")
	}
}
