package middleware

import (
	"bytes"
	"errors"
	stdlog "log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// requestLogs serves the requests and returns what the file sink received.
func requestLogs(t *testing.T, routes func(*gin.Engine), requests ...*http.Request) string {
	t.Helper()
	mode := gin.Mode()
	gin.SetMode(gin.TestMode)
	t.Cleanup(func() { gin.SetMode(mode); logger.SetRouteTemplates(nil) })
	dir := t.TempDir()
	log := logger.New(logger.Config{Level: "DEBUG", EnableFile: true, LogDir: dir, Environment: "production"})
	r := gin.New()
	r.Use(RecoveryMiddleware(log), LoggingMiddleware(log))
	routes(r)
	templates := []string{}
	for _, route := range r.Routes() {
		templates = append(templates, route.Path)
	}
	logger.SetRouteTemplates(templates)
	for _, req := range requests {
		r.ServeHTTP(httptest.NewRecorder(), req)
	}
	var out strings.Builder
	files, _ := filepath.Glob(filepath.Join(dir, "*.log"))
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		out.Write(raw)
	}
	return out.String()
}

func checkLogs(t *testing.T, out string, absent, present []string) {
	t.Helper()
	for _, s := range absent {
		if strings.Contains(out, s) {
			t.Fatalf("log contains %q: %s", s, out)
		}
	}
	for _, s := range present {
		if !strings.Contains(out, s) {
			t.Fatalf("log lost %q: %s", s, out)
		}
	}
}

func TestRequestLogsCarryNoContent(t *testing.T) {
	signIn := func(c *gin.Context) {
		c.Set(string(TenantContextKey), &models.Tenant{BaseModel: models.BaseModel{ID: 31}})
		c.Set(string(UserContextKey), &models.User{BaseModel: models.BaseModel{ID: 47}})
	}
	out := requestLogs(t, func(r *gin.Engine) {
		r.POST("/api/contacts/:id", signIn, func(c *gin.Context) {
			_ = c.Error(errors.New("private-error"))
			c.JSON(http.StatusConflict, gin.H{"code": "CONFLICT", "message": "private-reply"})
		})
		r.GET("/api/panic/:id", signIn, func(c *gin.Context) { panic("private-panic") })
	},
		httptest.NewRequest(http.MethodPost, "/api/contacts/6591234567@c.us?private-key", strings.NewReader(`{"note":"private-note"}`)),
		httptest.NewRequest(http.MethodGet, "/api/panic/6591234567@c.us", nil),
		httptest.NewRequest("PRIVATE-METHOD", "/api/private-name/zq7731?token=private-query", nil),
	)
	checkLogs(t, strings.ToLower(out), []string{"6591234567", "private", "zq7731"}, nil)
	checkLogs(t, out, nil, []string{"/api/contacts/:id", "code=CONFLICT", `"requestBytes":23`, "1 parameters",
		"OTHER [unmatched path]", `"statusCode":404`, "Panic recovered", "Request error"})
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		if strings.Contains(line, "/api/contacts/:id") || strings.Contains(line, "Panic recovered") {
			checkLogs(t, line, nil, []string{`"tenantId":31`, `"userId":47`})
		}
	}
}

// A tenant's administrators can read logs stored under it, so the scope decides, not the profile.
func TestAdminLogsUseAuthorizationScope(t *testing.T) {
	profileTenant, keyTenant := uint(52), uint(53)
	admin := func(role string, key *models.AdminAPIKey) gin.HandlerFunc {
		return func(c *gin.Context) {
			c.Set(string(AdminUserContextKey), &models.AdminUser{BaseModel: models.BaseModel{ID: 63}, Role: role, TenantID: &profileTenant})
			if key != nil {
				c.Set(string(AdminAPIKeyContextKey), key)
			}
		}
	}
	for _, tc := range []struct {
		name, tenant string
		signIn       gin.HandlerFunc
	}{
		{"tenant administrator", `"tenantId":52`, admin("admin", nil)},
		{"platform administrator with a profile tenant", "", admin("super_admin", nil)},
		{"tenant API key of a platform administrator", `"tenantId":53`, admin("super_admin", &models.AdminAPIKey{TenantID: &keyTenant})},
	} {
		t.Run(tc.name, func(t *testing.T) {
			out := requestLogs(t, func(r *gin.Engine) { r.GET("/admin/me", tc.signIn, func(c *gin.Context) {}) },
				httptest.NewRequest(http.MethodGet, "/admin/me", nil))
			checkLogs(t, out, nil, []string{"GET /admin/me", `"adminUserId":63`, tc.tenant})
			if tc.tenant == "" {
				checkLogs(t, out, []string{"tenantId"}, nil)
			}
		})
	}
}

func TestCredentialRouteLogsOmitQueryAndResponse(t *testing.T) {
	out := requestLogs(t, func(r *gin.Engine) {
		r.POST("/api/auth/password/reset", func(c *gin.Context) {
			c.JSON(http.StatusBadRequest, gin.H{"code": "SECRETCODE"})
		})
	}, httptest.NewRequest(http.MethodPost, "/api/auth/password/reset?secretkey&code=zq7731", strings.NewReader(`{"password":"secretpw"}`)))
	checkLogs(t, out, []string{"secret", "SECRET", "zq7731", `"query"`, "responseBody"}, []string{"/api/auth/password/reset", `"statusCode":400`})
}

// Logging must leave the body limit and the body itself to the handler.
func TestLoggingLeavesRequestBodyUnread(t *testing.T) {
	var readErr error
	requestLogs(t, func(r *gin.Engine) {
		r.Use(MaxBodySize(4))
		r.POST("/api/upload", func(c *gin.Context) { _, readErr = c.GetRawData() })
	}, httptest.NewRequest(http.MethodPost, "/api/upload", bytes.NewReader(make([]byte, 64))))
	if readErr == nil {
		t.Fatal("the body limit was bypassed")
	}
}

func TestGinDebugPrintDropsRedirectTargets(t *testing.T) {
	var buf bytes.Buffer
	previous := stdlog.Writer()
	stdlog.SetOutput(&buf)
	defer stdlog.SetOutput(previous)
	GinDebugPrint("redirecting request %d: %s --> %s", 301, "/a", "/a/?code=zq7731")
	if out := buf.String(); strings.Contains(out, "zq7731") || !strings.Contains(out, "301") {
		t.Fatal(out)
	}
}
