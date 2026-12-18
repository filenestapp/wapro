package api

import (
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
)

// The exemption lists are checked against the routes the server really registers, so a renamed
// route cannot silently become exempt or gated.
func TestVerifiedEmailExemptionsMatchRegisteredRoutes(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := NewRouter(Dependencies{})
	routes := map[string]bool{}
	for _, r := range router.Routes() {
		routes[r.Method+" "+r.Path] = true
	}

	ext := extensionVerifiedEmailExempt("/api")
	admin := adminVerifiedEmailExempt("/admin")
	for _, entry := range append(append([]string{}, ext...), admin...) {
		prefix, wildcard := strings.CutSuffix(entry, "/*")
		found := false
		for key := range routes {
			path := key[strings.Index(key, " ")+1:]
			if (wildcard && strings.HasPrefix(path, prefix+"/")) || (!wildcard && path == entry) {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("exemption %q matches no registered route", entry)
		}
	}

	mustExist := func(key string) {
		t.Helper()
		if !routes[key] {
			t.Fatalf("route %s is not registered", key)
		}
	}
	for _, key := range []string{
		"GET /api/auth/email/verification",
		"POST /api/auth/email/verification/send-code",
		"POST /api/auth/email/verification/confirm",
		"POST /api/auth/email/attach/send-code",
		"POST /api/auth/email/attach/confirm",
		"GET /api/billing/subscription",
		"POST /api/billing/portal-session",
		"GET /api/ws",
		"GET /api/ws/pending",
	} {
		mustExist(key)
		if !middleware.VerifiedEmailExempt(key[strings.Index(key, " ")+1:], ext) {
			t.Errorf("%s must stay reachable for an unverified workspace", key)
		}
	}
	for _, key := range []string{
		"POST /api/billing/checkout-session",
		"POST /api/ws/whatsapp-command",
		"POST /api/ws/task-push",
		"POST /api/user/ai/translator",
	} {
		mustExist(key)
		if middleware.VerifiedEmailExempt(key[strings.Index(key, " ")+1:], ext) {
			t.Errorf("%s must be gated", key)
		}
	}
	for _, key := range []string{
		"GET /admin/me",
		"POST /admin/logout",
		"GET /admin/auth/email/verification",
		"POST /admin/auth/email/verification/send-code",
		"POST /admin/auth/email/verification/confirm",
		"POST /admin/auth/email/attach/send-code",
		"POST /admin/auth/email/attach/confirm",
	} {
		mustExist(key)
		if !middleware.VerifiedEmailExempt(key[strings.Index(key, " ")+1:], admin) {
			t.Errorf("%s must stay reachable for an unverified workspace", key)
		}
	}
}
