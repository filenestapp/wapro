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
