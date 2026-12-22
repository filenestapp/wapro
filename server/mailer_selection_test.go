package main

import (
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func TestSelectMailer(t *testing.T) {
	for _, c := range []struct {
		key        string
		logOnly    bool
		production bool
		want       string
	}{
		{"key", false, true, "resend"},
		{"key", true, true, "resend"},
		{"key", true, false, "resend"},
		{"", true, false, "log"},
		{"", false, false, "none"},
		{"", true, true, "none"}, // codes must not reach a production log
		{"", false, true, "none"},
	} {
		cfg := &config.Config{}
		cfg.Mail.ResendAPIKey, cfg.Mail.LogOnly = c.key, c.logOnly
		got := "invalid"
		switch mailer := selectMailer(cfg, c.production).(type) {
		case nil:
			got = "none"
		case *services.ResendMailer:
			if mailer != nil {
				got = "resend"
			}
		case *services.LogMailer:
			if mailer != nil {
				got = "log"
			}
		}
		if got != c.want {
			t.Errorf("key=%t logOnly=%t production=%t: got %s, want %s", c.key != "", c.logOnly, c.production, got, c.want)
		}
	}
}
