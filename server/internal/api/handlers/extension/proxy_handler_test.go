package extension

import (
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestValidateProxyURLBlocksInternalTargets(t *testing.T) {
	blocked := []string{
		"http://127.0.0.1/admin",
		"http://169.254.169.254/latest/meta-data/",
		"http://10.0.0.5:8080/internal",
		"http://192.168.1.1/",
		"http://172.16.0.1/",
		"http://localhost:6379/",
		"file:///etc/passwd",
		"gopher://127.0.0.1:6379/_INFO",
	}

	for _, raw := range blocked {
		if err := validateProxyURL(raw); err == nil {
			t.Fatalf("expected validateProxyURL to reject %q", raw)
		}
	}

	if err := validateProxyURL("https://api.example.com/webhook"); err != nil {
		t.Fatalf("expected valid public HTTPS URL to pass, got: %v", err)
	}
}

func TestIsBlockedProxyIP(t *testing.T) {
	if !isBlockedProxyIP(net.ParseIP("169.254.169.254")) {
		t.Fatalf("expected AWS/GCP metadata IP to be blocked")
	}
	if !isBlockedProxyIP(net.ParseIP("100.64.0.1")) {
		t.Fatalf("expected CGNAT IP to be blocked")
	}
	if isBlockedProxyIP(net.ParseIP("93.184.216.34")) {
		t.Fatalf("expected public IP to be allowed")
	}
}

func TestProxyHandlerRejectsBlockedURL(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	h := NewProxyHandler()
	r.POST("/api/proxy", h.ProxyRequest)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/proxy", strings.NewReader(`{"url":"http://169.254.169.254/latest/meta-data/","method":"GET"}`))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)

	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for blocked metadata URL, got %d (%s)", w.Code, w.Body.String())
	}
}
