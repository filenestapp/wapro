package api

import (
	"bytes"
	stdlog "log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

// The cases go through NewRouter, so they fail when it stops applying the proxy policy.
func TestClientIPFollowsTrustedProxies(t *testing.T) {
	mode := gin.Mode()
	gin.SetMode(gin.TestMode)
	defer gin.SetMode(mode)
	quiet := logger.New(logger.Config{Level: "FATAL"})
	for _, tc := range []struct {
		name      string
		proxies   []string
		peer      string
		forwarded string
		want      string
	}{
		{"direct client cannot spoof", []string{"127.0.0.1"}, "203.0.113.9:1", "198.51.100.1", "203.0.113.9"},
		{"local proxy", []string{"127.0.0.1"}, "127.0.0.1:1", "203.0.113.9", "203.0.113.9"},
		{"spoofed entry before the real client", []string{"127.0.0.1"}, "127.0.0.1:1", "198.51.100.1, 203.0.113.9", "203.0.113.9"},
		{"proxy chain", []string{"127.0.0.1", "192.0.2.0/24"}, "127.0.0.1:1", "203.0.113.9, 192.0.2.4", "203.0.113.9"},
		{"IPv6 proxy", []string{"::1"}, "[::1]:1", "2001:db8::9", "2001:db8::9"},
		{"IPv4-mapped proxy", []string{"::ffff:192.0.2.4"}, "192.0.2.4:1", "203.0.113.9", "203.0.113.9"},
		{"IPv4-mapped range", []string{"::ffff:192.0.2.0/120"}, "192.0.2.4:1", "203.0.113.9", "203.0.113.9"},
		{"missing header ignores X-Real-IP", []string{"127.0.0.1"}, "127.0.0.1:1", "", "127.0.0.1"},
		{"malformed header ignores X-Real-IP", []string{"127.0.0.1"}, "127.0.0.1:1", "nope", "127.0.0.1"},
		{"no trusted proxy", nil, "127.0.0.1:1", "203.0.113.9", "127.0.0.1"},
		{"invalid setting trusts nobody", []string{"127.0.0.1", "nope"}, "127.0.0.1:1", "203.0.113.9", "127.0.0.1"},
		{"catch-all range trusts nobody", []string{"0.0.0.0/0"}, "203.0.113.9:1", "198.51.100.1", "203.0.113.9"},
		{"mapped catch-all trusts nobody", []string{"::ffff:0:0/96"}, "203.0.113.9:1", "198.51.100.1", "203.0.113.9"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := &config.Config{}
			cfg.App.TrustedProxies = tc.proxies
			r := NewRouter(Dependencies{Config: cfg, Logger: quiet})
			r.GET("/test-client-ip", func(c *gin.Context) { c.String(200, c.ClientIP()) })
			req := httptest.NewRequest("GET", "/test-client-ip", nil)
			req.RemoteAddr = tc.peer
			if tc.forwarded != "" {
				req.Header.Set("X-Forwarded-For", tc.forwarded)
			}
			req.Header.Set("X-Real-IP", "198.51.100.77")
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			if got := w.Body.String(); got != tc.want {
				t.Fatalf("ClientIP = %q, want %q", got, tc.want)
			}
		})
	}
}

// Gin prints redirect targets with their query in debug mode.
func TestRouterDebugRedirectOmitsQuery(t *testing.T) {
	mode, previous := gin.Mode(), stdlog.Writer()
	var buf bytes.Buffer
	stdlog.SetOutput(&buf)
	defer func() { gin.SetMode(mode); stdlog.SetOutput(previous) }()
	r := NewRouter(Dependencies{Logger: logger.New(logger.Config{Level: "FATAL"})})
	r.GET("/test-redirect/", func(c *gin.Context) {})
	gin.SetMode(gin.DebugMode)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest("GET", "/test-redirect?code=123456", nil))
	if w.Code != http.StatusMovedPermanently {
		t.Fatalf("status %d, want a redirect", w.Code)
	}
	if out := buf.String(); !strings.Contains(out, "redirecting request 301") || strings.Contains(out, "123456") {
		t.Fatal(out)
	}
}
