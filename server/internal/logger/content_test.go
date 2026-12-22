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

func TestWithoutCredentials(t *testing.T) {
	for in, want := range map[string]string{
		`{"data":[{"Name":"Ann","Portal_Password":"x1","API-Key":{"v":"x2"},"n":{"refresh_token":["x3"]}}]}`: `{"data":[{"API-Key":"[hidden]","Name":"Ann","Portal_Password":"[hidden]","n":{"refresh_token":"[hidden]"}}]}`,
		`Invalid token x4`: "16 bytes, non-JSON",
	} {
		if got := WithoutCredentials([]byte(in)); got != want {
			t.Errorf("got %s, want %s", got, want)
		}
	}
}
