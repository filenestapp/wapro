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

func TestOnlyFields(t *testing.T) {
	fields := map[string]bool{"data": false, "Name": true, "Owner": true}
	for in, want := range map[string]string{
		`{"data":[{"Name":"Ann","Portal_Username":"x1","Owner":{"Name":"Bo","key":"x2"}},"x3"],"message":"bad token x4"}`: `{"data":[{"Name":"Ann","Owner":{"Name":"Bo"}},"[hidden]"]}`,
		`{"data":"bad token x7","Name":null}`: `{"Name":null,"data":"[hidden]"}`,
		`"x5"`:                                `"[hidden]"`,
		`Invalid token x6`:                    "16 bytes, non-JSON",
	} {
		if got := OnlyFields([]byte(in), fields); got != want {
			t.Errorf("got %s, want %s", got, want)
		}
	}
}
