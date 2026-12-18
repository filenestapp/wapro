package middleware

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type stubVerifiedEmail struct {
	required bool
	verified map[uint]bool
	err      error
	calls    int
}

func (s *stubVerifiedEmail) RequireVerifiedEmail() bool { return s.required }
func (s *stubVerifiedEmail) TenantEmailVerified(ctx context.Context, tenantID uint) (bool, error) {
	s.calls++
	return s.verified[tenantID], s.err
}

func extensionRouter(checker VerifiedEmailChecker, user *models.User) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	api := r.Group("/api")
	api.Use(func(c *gin.Context) {
		if user != nil {
			c.Set(string(UserContextKey), user)
		}
		c.Next()
	})
	api.Use(RequireVerifiedEmail(checker, "/api/auth/*", "/api/billing/subscription"))
	ok := func(c *gin.Context) { c.Status(http.StatusOK) }
	for _, p := range []string{"/sync/contacts", "/auth/permissions", "/auth/email/verification", "/billing/subscription", "/billing/checkout-session", "/user/ai/translator"} {
		api.GET(p, ok)
	}
	api.GET("/ws/whatsapp-command", RequireWorkspaceWhenVerifying(checker), ok)
	return r
}

func get(r *gin.Engine, path string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
	return w
}

func TestRequireVerifiedEmailOffByDefault(t *testing.T) {
	stub := &stubVerifiedEmail{}
	r := extensionRouter(stub, &models.User{TenantID: 1})
	if w := get(r, "/api/sync/contacts"); w.Code != http.StatusOK {
		t.Fatalf("expected 200 while enforcement is off, got %d", w.Code)
	}
	if stub.calls != 0 {
		t.Fatal("no lookup expected while enforcement is off")
	}
}

func TestRequireVerifiedEmailBlocksUnverifiedWorkspaces(t *testing.T) {
	stub := &stubVerifiedEmail{required: true, verified: map[uint]bool{2: true}}
	unverified := extensionRouter(stub, &models.User{TenantID: 1})
	for _, p := range []string{"/api/sync/contacts", "/api/user/ai/translator", "/api/ws/whatsapp-command", "/api/billing/checkout-session"} {
		w := get(unverified, p)
		if w.Code != http.StatusForbidden || !strings.Contains(w.Body.String(), `"EMAIL_VERIFICATION_REQUIRED"`) {
			t.Fatalf("%s: expected 403 EMAIL_VERIFICATION_REQUIRED, got %d %s", p, w.Code, w.Body.String())
		}
	}
	for _, p := range []string{"/api/auth/permissions", "/api/auth/email/verification", "/api/billing/subscription"} {
		if w := get(unverified, p); w.Code != http.StatusOK {
			t.Fatalf("%s: exempt route should pass, got %d", p, w.Code)
		}
	}
	verified := extensionRouter(stub, &models.User{TenantID: 2})
	if w := get(verified, "/api/sync/contacts"); w.Code != http.StatusOK {
		t.Fatalf("verified workspace should pass, got %d", w.Code)
	}
	guest := extensionRouter(stub, &models.User{TenantID: 0})
	if w := get(guest, "/api/sync/contacts"); w.Code != http.StatusOK {
		t.Fatalf("guests are left to the entitlement checks, got %d", w.Code)
	}
	if w := get(guest, "/api/ws/whatsapp-command"); w.Code != http.StatusPaymentRequired || !strings.Contains(w.Body.String(), `"UPGRADE_REQUIRED"`) {
		t.Fatalf("guests may not use the wapro-app command bridge while verification is enforced, got %d %s", w.Code, w.Body.String())
	}
	if w := get(extensionRouter(&stubVerifiedEmail{}, &models.User{TenantID: 0}), "/api/ws/whatsapp-command"); w.Code != http.StatusOK {
		t.Fatalf("with enforcement off the command bridge keeps its current behaviour, got %d", w.Code)
	}
}

func TestRequireVerifiedEmailFailsClosedOnLookupError(t *testing.T) {
	stub := &stubVerifiedEmail{required: true, err: errors.New("db down")}
	r := extensionRouter(stub, &models.User{TenantID: 1})
	if w := get(r, "/api/sync/contacts"); w.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 when the lookup fails, got %d", w.Code)
	}
}

func adminRouter(checker VerifiedEmailChecker, admin *models.AdminUser) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	g := r.Group("/admin")
	g.Use(func(c *gin.Context) {
		c.Set(string(AdminUserContextKey), admin)
		c.Next()
	})
	g.Use(AdminRequireVerifiedEmail(checker, "/admin/logout", "/admin/me", "/admin/change-password", "/admin/auth/email/*"))
	ok := func(c *gin.Context) { c.Status(http.StatusOK) }
	for _, p := range []string{"/me", "/users", "/auth/email/verification", "/billing/subscription"} {
		g.GET(p, ok)
	}
	return r
}

func TestAdminRequireVerifiedEmail(t *testing.T) {
	stub := &stubVerifiedEmail{required: true, verified: map[uint]bool{2: true}}
	one, two := uint(1), uint(2)

	r := adminRouter(stub, &models.AdminUser{TenantID: &one})
	for _, p := range []string{"/admin/users", "/admin/billing/subscription"} {
		if w := get(r, p); w.Code != http.StatusForbidden || !strings.Contains(w.Body.String(), `"EMAIL_VERIFICATION_REQUIRED"`) {
			t.Fatalf("%s: expected 403 EMAIL_VERIFICATION_REQUIRED, got %d", p, w.Code)
		}
	}
	for _, p := range []string{"/admin/me", "/admin/auth/email/verification"} {
		if w := get(r, p); w.Code != http.StatusOK {
			t.Fatalf("%s: exempt route should pass, got %d", p, w.Code)
		}
	}
	if w := get(adminRouter(stub, &models.AdminUser{TenantID: &two}), "/admin/users"); w.Code != http.StatusOK {
		t.Fatalf("verified workspace admin should pass, got %d", w.Code)
	}
	if w := get(adminRouter(stub, &models.AdminUser{IsSuperAdmin: true, TenantID: &one}), "/admin/users"); w.Code != http.StatusOK {
		t.Fatalf("super admin should pass, got %d", w.Code)
	}
	if w := get(adminRouter(stub, &models.AdminUser{Role: "super_admin", TenantID: &one}), "/admin/users"); w.Code != http.StatusOK {
		t.Fatalf("legacy super_admin role should pass, got %d", w.Code)
	}
	if w := get(adminRouter(stub, &models.AdminUser{}), "/admin/users"); w.Code != http.StatusOK {
		t.Fatalf("tenantless admin should pass, got %d", w.Code)
	}
}
