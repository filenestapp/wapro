package middleware

import (
	"strings"
	"testing"
)

func TestRedactRequestBody(t *testing.T) {
	in := `{"email":"a@wapro.test","password":"hunter22","code":"123456","nested":{"idToken":"eyJ...","codeVerifier":"v"},"items":[{"newPassword":"x"}],"purpose":"register"}`
	out := RedactRequestBody([]byte(in))
	for _, secret := range []string{"hunter22", "123456", "eyJ...", `"v"`, `"x"`} {
		if strings.Contains(out, secret) {
			t.Fatalf("redacted body still contains %s: %s", secret, out)
		}
	}
	for _, kept := range []string{"a@wapro.test", "register"} {
		if !strings.Contains(out, kept) {
			t.Fatalf("redacted body lost %s: %s", kept, out)
		}
	}
	if got := RedactRequestBody([]byte("password=hunter22")); strings.Contains(got, "hunter22") {
		t.Fatalf("non-JSON body leaked: %s", got)
	}
	resp := RedactResponseBody([]byte(`{"code":"INVALID_CODE","data":{"token":"jwt-secret"}}`))
	if !strings.Contains(resp, "INVALID_CODE") || strings.Contains(resp, "jwt-secret") {
		t.Fatalf("unexpected response redaction: %s", resp)
	}
}

func TestIsCredentialPath(t *testing.T) {
	for _, p := range []string{"/api/auth/login", "/api/auth/google/exchange", "/admin/login", "/admin/register", "/admin/users/1/password"} {
		if !IsCredentialPath(p) {
			t.Errorf("%s should be treated as a credential path", p)
		}
	}
	for _, p := range []string{"/api/contacts", "/admin/billing/subscription"} {
		if IsCredentialPath(p) {
			t.Errorf("%s should not be treated as a credential path", p)
		}
	}
}
