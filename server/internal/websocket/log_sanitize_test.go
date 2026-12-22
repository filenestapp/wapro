package websocket

import "testing"

func TestLoggableActionDropsCredentialQueries(t *testing.T) {
	cases := map[string]string{
		"POST:/api/auth/password/reset?code=123456": "POST:/api/auth/password/reset",
		"POST:auth/email/send-code?email=a@b.c":     "POST:auth/email/send-code",
		"/api/auth/google?idToken=x":                "/api/auth/google",
		"auth/x?code=1:2":                           "auth/x",
		"GET:/api/contacts?emailCode=123456":        "GET:/api/contacts",
		"GET:/api/contacts/6591234567@c.us":         "GET:/api/contacts/[id]",
	}
	for in, want := range cases {
		if got := loggableAction(in); got != want {
			t.Errorf("loggableAction(%q) = %q, want %q", in, got, want)
		}
	}
}
