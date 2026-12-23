package main

import (
	"bytes"
	"context"
	"strings"
	"testing"
)

// Only the last one may try to connect.
func TestRunNeedsAnExplicitDatabase(t *testing.T) {
	const dsn = "root:hidden@tcp(127.0.0.1:1)/flows"
	t.Setenv("DATABASE_DSN", dsn)
	for _, c := range []struct {
		name, dsn, want string
		args            []string
	}{
		{"no database", "", "set FLOW_CLEANUP_DSN", nil},
		{"broken", "root:hidden@", "not valid", nil},
		{"no name", "root:hidden@tcp(127.0.0.1:1)/", "names no database", nil},
		{"apply without the name", dsn, "-apply needs -database", []string{"-apply"}},
		{"apply with another name", dsn, "-apply needs -database", []string{"-apply", "-database", "other"}},
		{"extra argument", dsn, "unexpected argument", []string{"apply"}},
		{"not reachable", dsn, "could not connect", []string{"-apply", "-database", "flows"}},
	} {
		var out bytes.Buffer
		err := run(context.Background(), c.args, c.dsn, &out)
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: %v", c.name, err)
			continue
		}
		if strings.Contains(out.String()+err.Error(), "hidden") {
			t.Errorf("%s: the password was printed", c.name)
		}
	}
}
