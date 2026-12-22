package logger

import (
	"testing"
)

func TestContentIsHiddenByDefault(t *testing.T) {
	if got := Content("chat@c.us"); got != "[hidden]" {
		t.Fatal(got)
	}
	SetContentLogging(true)
	defer SetContentLogging(false)
	if got := Content("chat@c.us"); got != "chat@c.us" {
		t.Fatal(got)
	}
}
