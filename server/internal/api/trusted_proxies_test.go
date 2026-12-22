package api

import (
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
)

func TestClientIPFollowsTrustedProxies(t *testing.T) {
	gin.SetMode(gin.TestMode)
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
		{"no trusted proxy", nil, "127.0.0.1:1", "203.0.113.9", "127.0.0.1"},
		{"invalid setting trusts nobody", []string{"127.0.0.1", "nope"}, "127.0.0.1:1", "203.0.113.9", "127.0.0.1"},
		{"catch-all range trusts nobody", []string{"0.0.0.0/0"}, "203.0.113.9:1", "198.51.100.1", "203.0.113.9"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := &config.Config{}
			cfg.App.TrustedProxies = tc.proxies
			r := gin.New()
			configureTrustedProxies(r, cfg)
			r.GET("/", func(c *gin.Context) { c.String(200, c.ClientIP()) })
			req := httptest.NewRequest("GET", "/", nil)
			req.RemoteAddr = tc.peer
			req.Header.Set("X-Forwarded-For", tc.forwarded)
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			if got := w.Body.String(); got != tc.want {
				t.Fatalf("ClientIP = %q, want %q", got, tc.want)
			}
		})
	}
}
