package config

import (
	"os"
	"slices"
	"testing"
)

func TestLoadLoggingBooleansAndValidateProduction(t *testing.T) {
	t.Setenv("LOG_ENABLE_DB", "true")
	t.Setenv("LOG_ENABLE_SQL", "false")
	t.Setenv("ENVIRONMENT", "production")
	t.Setenv("JWT_SECRET", "change-me")
	t.Setenv("RESEND_API_KEY", "re_test_placeholder")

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
	t.Setenv("RESEND_API_KEY", "")
	t.Setenv("AUTH_EMAIL_CODE_REQUIRED", "false")
	if cfg := Load(); cfg.Auth.EmailCodeRequired || cfg.ValidateProduction() != nil {
		t.Fatal("expected false to switch the email code off")
	}
	t.Setenv("AUTH_EMAIL_CODE_REQUIRED", "")

	cfg := Load()
	if !cfg.Auth.EmailCodeRequired {
		t.Fatal("expected the email code to be required by default")
	}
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
	t.Setenv("GOOGLE_OAUTH_DESKTOP_CLIENT_ID", `  "  desktop-id  "  `)
	t.Setenv("GOOGLE_OAUTH_DESKTOP_CLIENT_SECRET", "  '  test-value  '  ")
	cfg := Load()
	if cfg.Auth.GoogleDesktopClientID != "desktop-id" || cfg.Auth.GoogleDesktopClientSecret != "test-value" {
		t.Fatal("desktop exchange settings must be unquoted and trimmed")
	}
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
	for _, raw := range []string{"   ", `"  "`, `'  '`} {
		t.Setenv("RESEND_API_KEY", raw)
		if got := Load().Mail.ResendAPIKey; got != "" {
			t.Fatalf("key %q must load as empty, got %q", raw, got)
		}
	}
}

func TestValidateProductionRejectsWeakEmailCodeSecret(t *testing.T) {
	t.Setenv("ENVIRONMENT", "production")
	t.Setenv("JWT_SECRET", "a-very-strong-production-jwt-secret-key")
	t.Setenv("RESEND_API_KEY", "re_test_placeholder")
	t.Setenv("AUTH_EMAIL_CODE_SECRET", "short")
	if err := Load().ValidateProduction(); err == nil {
		t.Fatal("expected a weak AUTH_EMAIL_CODE_SECRET to be rejected in production")
	}
	t.Setenv("AUTH_EMAIL_CODE_SECRET", `"  "`)
	cfg := Load()
	if cfg.Auth.EmailCodeSecret != cfg.Security.JWTSecret {
		t.Fatal("a blank AUTH_EMAIL_CODE_SECRET must fall back to JWT_SECRET")
	}
	if err := cfg.ValidateProduction(); err != nil {
		t.Fatalf("fallback to the JWT secret should pass, got %v", err)
	}
}

func TestValidateProductionRequiresResendWhenVerifiedEmailRequired(t *testing.T) {
	t.Setenv("ENVIRONMENT", "production")
	t.Setenv("JWT_SECRET", "a-very-strong-production-jwt-secret-key")
	t.Setenv("AUTH_EMAIL_CODE_REQUIRED", "false")
	t.Setenv("AUTH_REQUIRE_VERIFIED_EMAIL", "true")
	t.Setenv("RESEND_API_KEY", "")

	cfg := Load()
	if !cfg.Auth.RequireVerifiedEmail {
		t.Fatal("AUTH_REQUIRE_VERIFIED_EMAIL=true should be read")
	}
	if err := cfg.ValidateProduction(); err == nil {
		t.Fatalf("expected ValidateProduction to fail without RESEND_API_KEY")
	}
	cfg.Mail.ResendAPIKey = "re_test_placeholder"
	if err := cfg.ValidateProduction(); err != nil {
		t.Fatalf("expected ValidateProduction to pass with RESEND_API_KEY, got: %v", err)
	}
}

func TestTrustedProxiesSetting(t *testing.T) {
	t.Chdir(t.TempDir())            // no .env file
	t.Setenv("TRUSTED_PROXIES", "") // restored after the test
	os.Unsetenv("TRUSTED_PROXIES")
	if got := Load().App.TrustedProxies; !slices.Equal(got, []string{"127.0.0.1", "::1"}) {
		t.Fatalf("default = %v", got)
	}
	t.Setenv("TRUSTED_PROXIES", "none")
	if got := Load().App.TrustedProxies; len(got) != 0 {
		t.Fatalf("none = %v", got)
	}
}

func TestNormalizeTrustedProxies(t *testing.T) {
	got, err := NormalizeTrustedProxies([]string{"10.1.2.3/8", "fc00::/7", "::1", "::ffff:192.0.2.1", "::ffff:192.0.2.0/120"})
	want := []string{"10.0.0.0/8", "fc00::/7", "::1", "192.0.2.1", "192.0.2.0/24"}
	if err != nil || !slices.Equal(got, want) {
		t.Fatalf("got %v, %v; want %v", got, err, want)
	}
	for _, bad := range []string{"0.0.0.0/0", "::/0", "0.0.0.0/1", "::/1", "::ffff:0:0/96", "::ffff:0:0/95", "::ffff:0.0.0.0/97",
		"proxy.local", "10.0.0.0/99", "fe80::1%en0", ""} {
		if _, err := NormalizeTrustedProxies([]string{bad}); err == nil {
			t.Errorf("%q must be rejected", bad)
		}
	}
}

func TestSensitiveContentLoggingDefaultsToOff(t *testing.T) {
	t.Chdir(t.TempDir()) // no .env file
	for value, want := range map[string]bool{"": false, "false": false, "1": false, "true": true} {
		t.Setenv("LOG_SENSITIVE_CONTENT", value)
		if got := Load().Logging.SensitiveContent; got != want {
			t.Errorf("%q: %v", value, got)
		}
	}
}

func TestLoadLocalEnvFile(t *testing.T) {
	t.Chdir(t.TempDir())
	write := func(name, content string) {
		if err := os.WriteFile(name, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write(".env", "OPENAI_API_KEY=env\nOPENAI_MODEL=env\nAPP_PORT=1\n")
	write(".env.local", "OPENAI_API_KEY=local\nAPP_PORT=2\n")

	load := func(t *testing.T, file string) [3]string {
		t.Setenv("LOCAL_ENV_FILE", file)
		t.Setenv("APP_PORT", "3")
		for _, key := range []string{"OPENAI_API_KEY", "OPENAI_MODEL"} {
			t.Setenv(key, "") // restores the original value after the test
			os.Unsetenv(key)
		}
		cfg := Load()
		return [3]string{os.Getenv("OPENAI_API_KEY"), os.Getenv("OPENAI_MODEL"), cfg.App.Port}
	}

	for name, tc := range map[string]struct {
		file string
		want [3]string
	}{
		"local file wins over .env, the shell wins over both": {".env.local", [3]string{"local", "env", "3"}},
		"missing local file":           {"missing", [3]string{"env", "env", "3"}},
		"not set, as on a real server": {"", [3]string{"env", "env", "3"}},
	} {
		t.Run(name, func(t *testing.T) {
			if got := load(t, tc.file); got != tc.want {
				t.Fatalf("got %v, want %v", got, tc.want)
			}
		})
	}
}
