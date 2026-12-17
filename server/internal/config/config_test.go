package config

import "testing"

func TestLoadLoggingBooleansAndValidateProduction(t *testing.T) {
	t.Setenv("LOG_ENABLE_DB", "true")
	t.Setenv("LOG_ENABLE_SQL", "false")
	t.Setenv("ENVIRONMENT", "production")
	t.Setenv("JWT_SECRET", "change-me")

	cfg := Load()
	if !cfg.Logging.EnableDB {
		t.Fatalf("expected LOG_ENABLE_DB=true to set EnableDB=true")
	}
	if cfg.Logging.EnableSQL {
		t.Fatalf("expected LOG_ENABLE_SQL=false to set EnableSQL=false")
	}
	if err := cfg.ValidateProduction(); err == nil {
		t.Fatalf("expected ValidateProduction to fail with default JWT_SECRET")
	}

	cfg.Security.JWTSecret = "a-very-strong-production-jwt-secret-key"
	if err := cfg.ValidateProduction(); err != nil {
		t.Fatalf("expected ValidateProduction to pass with strong secret, got: %v", err)
	}
}

func TestValidateProductionRequiresResendWhenEmailCodeRequired(t *testing.T) {
	t.Setenv("ENVIRONMENT", "production")
	t.Setenv("JWT_SECRET", "a-very-strong-production-jwt-secret-key")
	t.Setenv("AUTH_EMAIL_CODE_REQUIRED", "true")
	t.Setenv("RESEND_API_KEY", "")

	cfg := Load()
	if err := cfg.ValidateProduction(); err == nil {
		t.Fatalf("expected ValidateProduction to fail without RESEND_API_KEY")
	}
	cfg.Mail.ResendAPIKey = "re_test_placeholder"
	if err := cfg.ValidateProduction(); err != nil {
		t.Fatalf("expected ValidateProduction to pass with RESEND_API_KEY, got: %v", err)
	}
	if cfg.Auth.EmailCodeSecret != "a-very-strong-production-jwt-secret-key" {
		t.Fatalf("expected email code secret to default to JWT_SECRET")
	}
}

func TestGoogleDesktopClientIDIsAcceptedAudience(t *testing.T) {
	t.Setenv("GOOGLE_OAUTH_CLIENT_ID", "web-id")
	t.Setenv("GOOGLE_OAUTH_CLIENT_IDS", "ext-id, web-id")
	t.Setenv("GOOGLE_OAUTH_DESKTOP_CLIENT_ID", "desktop-id")
	cfg := Load()
	want := []string{"web-id", "ext-id", "desktop-id"}
	if len(cfg.Auth.GoogleClientIDs) != len(want) {
		t.Fatalf("got %v, want %v", cfg.Auth.GoogleClientIDs, want)
	}
	for i := range want {
		if cfg.Auth.GoogleClientIDs[i] != want[i] {
			t.Fatalf("got %v, want %v", cfg.Auth.GoogleClientIDs, want)
		}
	}
}

func TestValidateProductionChecksMailTransport(t *testing.T) {
	t.Setenv("ENVIRONMENT", "production")
	t.Setenv("JWT_SECRET", "a-very-strong-production-jwt-secret-key")
	t.Setenv("RESEND_API_KEY", "re_test_placeholder")
	t.Setenv("RESEND_API_BASE_URL", "http://api.resend.com")
	cfg := Load()
	if err := cfg.ValidateProduction(); err == nil {
		t.Fatal("expected http Resend URL to be rejected in production")
	}
	cfg.Mail.ResendAPIBaseURL = "https://api.resend.com"
	cfg.Mail.From = "not an address"
	if err := cfg.ValidateProduction(); err == nil {
		t.Fatal("expected invalid MAIL_FROM to be rejected in production")
	}
	cfg.Mail.From = "WAPro <no-reply@wapro.ai>"
	if err := cfg.ValidateProduction(); err != nil {
		t.Fatalf("expected valid mail settings to pass, got %v", err)
	}
	for _, bad := range []string{
		"https://user:pw@api.resend.com",
		"https://api.resend.com?",
		"https://api.resend.com?x=1",
		"https://api.resend.com#",
		"https://api.resend.com#frag",
		"https://:443",
		"https://api.resend.com:70000",
		"https://api.resend.com:0",
	} {
		cfg.Mail.ResendAPIBaseURL = bad
		if err := cfg.ValidateProduction(); err == nil {
			t.Errorf("expected %q to be rejected in production", bad)
		}
	}
	cfg.Mail.ResendAPIBaseURL = "https://api.resend.com:443"
	if err := cfg.ValidateProduction(); err != nil {
		t.Fatalf("expected an explicit valid port to pass, got %v", err)
	}
}

func TestResendKeyIsTrimmed(t *testing.T) {
	t.Setenv("RESEND_API_KEY", "   ")
	if got := Load().Mail.ResendAPIKey; got != "" {
		t.Fatalf("whitespace-only key must load as empty, got %q", got)
	}
}
