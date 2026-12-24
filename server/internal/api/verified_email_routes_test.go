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

// Without team_portal a workspace keeps its account and billing, its WhatsApp users, and the
// removal of administrators, sessions, API keys and seat invitations. Nothing else.
func TestTeamPortalExemptionsMatchRegisteredRoutes(t *testing.T) {
	router := gin.New()
	SetupAdminRoutes(router, Dependencies{})
	open := map[string]bool{"/admin/logout": true, "/admin/me": true, "/admin/change-password": true}
	methods := map[string]bool{
		"GET /admin/users": true, "GET /admin/users/:id": true, "PUT /admin/users/:id": true, "DELETE /admin/users/:id": true,
		"GET /admin/admin-users": true, "GET /admin/admin-users/:id": true, "DELETE /admin/admin-users/:id": true,
		"GET /admin/sessions": true, "GET /admin/sessions/:id": true, "DELETE /admin/sessions/:id": true,
		"GET /admin/api-keys": true, "GET /admin/api-keys/:id": true, "DELETE /admin/api-keys/:id": true,
		"GET /admin/seats/invitations": true, "DELETE /admin/seats/invitations/:id": true,
	}
	found, billing := 0, 0
	for _, r := range router.Routes() {
		if isPublicAdminOpenAPIRoute(r.Path) {
			continue
		}
		want := open[r.Path] || strings.HasPrefix(r.Path, "/admin/auth/email/") || strings.HasPrefix(r.Path, "/admin/billing/") || methods[r.Method+" "+r.Path]
		if methods[r.Method+" "+r.Path] {
			found++
		}
		if strings.HasPrefix(r.Path, "/admin/billing/") {
			billing++
		}
		if got := middleware.RouteExempt(r.Method, r.Path, adminTeamPortalExempt("/admin")); got != want {
			t.Errorf("%s %s: exempt=%v, want %v", r.Method, r.Path, got, want)
		}
	}
	if billing < 3 || found != len(methods) {
		t.Errorf("found %d billing routes and %d of %d other open routes", billing, found, len(methods))
	}
}
