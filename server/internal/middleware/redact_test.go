package middleware

import (
	"net/url"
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

func TestRedactRequestBodyMasksNumericCodes(t *testing.T) {
	out := RedactRequestBody([]byte(`{"emailCode":123456,"code":654321,"name":"x"}`))
	if strings.Contains(out, "123456") || strings.Contains(out, "654321") || !strings.Contains(out, `"name":"x"`) {
		t.Fatalf("numeric codes must be masked: %s", out)
	}
}

func TestSanitizedPathDropsCredentialQueries(t *testing.T) {
	if got := sanitizedPath("/api/auth/password/reset?code=123456"); got != "/api/auth/password/reset" {
		t.Fatalf("got %q", got)
	}
	if got := sanitizedPath("/api/contacts?emailCode=123456"); got != "/api/contacts" {
		t.Fatalf("queries are dropped from every path, got %q", got)
	}
	if got := loggedQuery("emailCode=123456&page=2", false); strings.Contains(got, "123456") || !strings.Contains(got, "page=2") {
		t.Fatalf("sensitive query keys are masked on every route, got %q", got)
	}
}

func TestRedactQueryValuesMasksSensitiveKeys(t *testing.T) {
	out := RedactQueryValues(url.Values{"emailCode": {"123456"}, "page": {"2"}})
	if strings.Contains(out, "123456") || !strings.Contains(out, "page=2") {
		t.Fatalf("got %s", out)
	}
}
