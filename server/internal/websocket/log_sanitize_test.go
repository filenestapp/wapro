package websocket

import "testing"

func TestLoggableActionDropsCredentialQueries(t *testing.T) {
	cases := map[string]string{
		"POST:/api/auth/password/reset?code=123456": "POST:/api/auth/password/reset",
		"POST:auth/email/send-code?email=a@b.c":     "POST:auth/email/send-code",
		"/api/auth/google?idToken=x":                "/api/auth/google",
		"GET:/api/contacts?page=2":                  "GET:/api/contacts?page=2",
	}
	for in, want := range cases {
		if got := loggableAction(in); got != want {
			t.Errorf("loggableAction(%q) = %q, want %q", in, got, want)
		}
	}
}
