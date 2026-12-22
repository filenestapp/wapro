package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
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
	autoIncrement := regexp.MustCompile(` AUTO_INCREMENT=\d+`)
	schema := func(database string) string {
		var all strings.Builder
		for _, table := range strings.Fields(query(database, "SHOW TABLES")) {
			all.WriteString(query(database, "SHOW CREATE TABLE `"+table+"`"))
		}
		return autoIncrement.ReplaceAllString(all.String(), "")
	}
	files, err := filepath.Glob("../../migrations/*.sql")
	if err != nil || len(files) == 0 {
		t.Fatalf("no SQL migrations found: %v", err)
	}
	dir := t.TempDir()

	// The runner connects over TCP, which the test server does not offer. This mysql sends it to the socket.
	client, err := exec.LookPath("mysql")
	if err != nil {
		t.Fatal(err)
	}
	shim := "#!/bin/sh\nexec '" + client + "' --no-defaults --no-login-paths \"$@\" --protocol=SOCKET --socket='" + socket + "'\n"
	if err := os.WriteFile(filepath.Join(dir, "mysql"), []byte(shim), 0o700); err != nil {
		t.Fatal(err)
	}
	migrate := func() string {
		t.Helper()
		cmd := exec.Command("bash", "../../scripts/run-migrations.sh")
		cmd.Env = append(os.Environ(), "PATH="+dir+":"+os.Getenv("PATH"), "DATABASE_DSN=root:@tcp(localhost:3306)/"+existing)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("run-migrations.sh: %v\n%s", err, out)
		}
		return string(out)
	}
	if got := strings.Count(migrate(), "apply "); got != len(files) {
		t.Fatalf("the first run applied %d of %d files", got, len(files))
	}
	before := schema(existing)
	query(existing, "INSERT INTO tenants (external_id, code, name) VALUES ('kept', 'kept', 'Kept')")
	rows := query(existing, "SELECT * FROM tenants")
	if out := migrate(); strings.Contains(out, "apply ") || strings.Count(out, "skip ") != len(files) {
		t.Errorf("the second run did not skip every file:\n%s", out)
	}
	if schema(existing) != before || query(existing, "SELECT * FROM tenants") != rows {
		t.Error("the second run changed the schema or the tenant row")
	}

	binary := filepath.Join(dir, "migrate")
	if out, err := exec.Command("go", "build", "-o", binary, ".").CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	run := func(server, database string, args ...string) (string, error) {
		cmd := exec.Command(binary, args...)
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "DATABASE_DSN=root@unix("+server+")/"+database+"?charset=utf8mb4&parseTime=True",
			"LOG_DIR="+dir, "ADMIN_INITIAL_PASSWORD=synthetic-pass-1")
		out, err := cmd.CombinedOutput()
		return string(out), err
	}
	if !strings.Contains(before, "uq_tenant_public_configs_tenant_id") {
		t.Fatal("the SQL files did not create the expected schema")
	}
	// The missing socket proves that the refusal comes before any connection.
	for _, target := range [][2]string{{socket, empty}, {socket, existing}, {socket + ".missing", empty}} {
		for _, args := range [][]string{nil, {"-action=migrate"}, {"-action=migrate"}, {"-action=init"}, {"-action=reset", "-force"}} {
			if out, err := run(target[0], target[1], args...); err == nil || !strings.Contains(out, "run-migrations.sh") {
				t.Errorf("%v on %v was not refused: %v\n%s", args, target, err, out)
			}
		}
	}
	for _, action := range []string{"validate", "create-admin", "create-admin"} {
		if out, err := run(socket, existing, "-action="+action); err != nil || !strings.Contains(out, "database: "+existing+" at "+socket) {
			t.Errorf("%s: %v\n%s", action, err, out)
		}
	}
	if got := strings.TrimSpace(query(existing, "SELECT COUNT(*) FROM admin_users")); got != "1" {
		t.Errorf("got %s administrators, want 1", got)
	}
	if schema(empty) != "" {
		t.Error("the command created tables in an empty database")
	}
	if schema(existing) != before || query(existing, "SELECT * FROM tenants") != rows {
		t.Error("the schema or the tenant row changed")
	}
}
