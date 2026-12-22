package main

import (
	"fmt"
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
)

func TestSelectMailer(t *testing.T) {
	const resend, logOnly, none = "*services.ResendMailer", "*services.LogMailer", "<nil>"
	for _, c := range []struct {
		key        string
		logOnly    bool
		production bool
		want       string
	}{
		{"key", false, true, resend},
		{"key", true, true, resend},
		{"key", true, false, resend},
		{"", true, false, logOnly},
		{"", false, false, none},
		{"", true, true, none}, // codes must not reach a production log
		{"", false, true, none},
	} {
		cfg := &config.Config{}
		cfg.Mail.ResendAPIKey, cfg.Mail.LogOnly = c.key, c.logOnly
		mailer := selectMailer(cfg, c.production)
		// main compares the interface with nil, so a typed nil would count as a mailer.
		if got := fmt.Sprintf("%T", mailer); got != c.want || (mailer == nil) != (c.want == none) {
			t.Errorf("key=%t logOnly=%t production=%t: got %s, want %s", c.key != "", c.logOnly, c.production, got, c.want)
		}
	}
}
