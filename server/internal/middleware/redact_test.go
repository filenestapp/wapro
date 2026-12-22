package middleware

import "testing"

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
