package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestExtractAdminAPIKeyAcceptsBearerWAKPrefix(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/admin/mcp", nil)
	c.Request.Header.Set("Authorization", "Bearer wak_abc123")

	if got := extractAdminAPIKey(c); got != "wak_abc123" {
		t.Fatalf("extractAdminAPIKey() = %q, want wak_abc123", got)
	}
}

func TestExtractAdminAPIKeyDoesNotTreatNormalBearerAsAPIKey(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/admin/mcp", nil)
	c.Request.Header.Set("Authorization", "Bearer session-token")

	if got := extractAdminAPIKey(c); got != "" {
		t.Fatalf("extractAdminAPIKey() = %q, want empty string", got)
	}
}
