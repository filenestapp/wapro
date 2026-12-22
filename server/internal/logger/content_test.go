package logger

import (
	"errors"
	"fmt"
	"testing"
)

func TestContentIsHiddenByDefault(t *testing.T) {
	err := errors.New("private words")
	if got := fmt.Sprintf("%v|%s", Content("chat@c.us"), ErrorDetail(err)); got != "[hidden]|unclassified error (13 bytes)" {
		t.Fatal(got)
	}
	SetContentLogging(true)
	defer SetContentLogging(false)
	if got := fmt.Sprintf("%v|%s|%s", Content("chat@c.us"), ErrorDetail(err), ErrorDetail(nil)); got != "chat@c.us|private words|" {
		t.Fatal(got)
	}
}
