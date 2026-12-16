package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func TestIsOriginAllowed(t *testing.T) {
	if IsOriginAllowed("https://evil.example", []string{"*"}, "production") {
		t.Fatalf("production must reject arbitrary origin even when ALLOWED_ORIGINS=*")
	}
	if !IsOriginAllowed("https://web.whatsapp.com", []string{"*"}, "production") {
		t.Fatalf("production fallback must allow https://web.whatsapp.com")
	}
	if !IsOriginAllowed("chrome-extension://abcdefg", []string{"*"}, "production") {
		t.Fatalf("production fallback must allow chrome-extension://* origins")
	}
	if !IsOriginAllowed("https://app.custom.com", []string{"https://app.custom.com"}, "production") {
		t.Fatalf("explicitly allowed origin must be permitted")
	}
	if !IsOriginAllowed("http://localhost:5173", []string{"*"}, "development") {
		t.Fatalf("development should allow wildcard origins")
	}
}

func TestRateLimitBlocksExcessRequests(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/limited", RateLimit("test-bucket-"+time.Now().Format(time.RFC3339Nano), 2, time.Minute), func(c *gin.Context) {
		c.Status(http.StatusOK)
	})

	for i := 0; i < 2; i++ {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/limited", nil)
		req.RemoteAddr = "203.0.113.10:1234"
		r.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Fatalf("request %d expected 200, got %d", i+1, w.Code)
		}
	}

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/limited", nil)
	req.RemoteAddr = "203.0.113.10:1234"
	r.ServeHTTP(w, req)
	if w.Code != http.StatusTooManyRequests {
		t.Fatalf("3rd request expected 429, got %d", w.Code)
	}
}

func TestMaxBodySizeEnforcesLimit(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.POST("/body", MaxBodySize(8), func(c *gin.Context) {
		buf := make([]byte, 32)
		_, err := c.Request.Body.Read(buf)
		if err != nil {
			c.Status(http.StatusRequestEntityTooLarge)
			return
		}
		c.Status(http.StatusOK)
	})

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/body", strings.NewReader("0123456789abcdef"))
	r.ServeHTTP(w, req)
	if w.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 when body exceeds cap, got %d", w.Code)
	}
}
