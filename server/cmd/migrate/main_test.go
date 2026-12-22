package main

import (
	"strings"
	"testing"
)

func TestSchemaActionsAreRefused(t *testing.T) {
	for _, action := range []string{"", "migrate", "init", "reset"} {
		if err := checkAction(action); err == nil || !strings.Contains(err.Error(), "run-migrations.sh") {
			t.Errorf("%q: got %v, want a pointer to the SQL migrations", action, err)
		}
	}
	for _, action := range []string{"create-admin", "seed", "clear-seed", "validate"} {
		if err := checkAction(action); err != nil {
			t.Errorf("%q: %v", action, err)
		}
	}
	if checkAction("other") == nil {
		t.Error("an unknown action was accepted")
	}
}
