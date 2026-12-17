package extension

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func TestAuthContractErrorEnvelope(t *testing.T) {
	gin.SetMode(gin.TestMode)
	// No email code service wired: send-code must return the contract envelope, not a 500.
	authSvc := services.NewAuthService(nil, nil, nil, "secret", time.Hour, time.Hour, time.Minute)
	h := NewAuthHandler(authSvc, nil)
	r := gin.New()
	r.POST("/api/auth/email/send-code", h.SendEmailCode)
	r.POST("/api/auth/google", h.GoogleSignIn)

	cases := []struct {
		path, body, code string
		status           int
	}{
		{"/api/auth/email/send-code", `{"email":"a@wapro.test","purpose":"register"}`, "EMAIL_CODE_UNAVAILABLE", http.StatusServiceUnavailable},
		{"/api/auth/google", `{"idToken":"x"}`, "GOOGLE_NOT_CONFIGURED", http.StatusServiceUnavailable},
	}
	for _, tc := range cases {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(tc.body))
		req.Header.Set("Content-Type", "application/json")
		r.ServeHTTP(w, req)
		if w.Code != tc.status {
			t.Fatalf("%s: expected %d, got %d (%s)", tc.path, tc.status, w.Code, w.Body.String())
		}
		var body map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatalf("%s: invalid json: %v", tc.path, err)
		}
		if body["code"] != tc.code || body["message"] == "" {
			t.Fatalf("%s: unexpected body %v", tc.path, body)
		}
	}

	// Malformed request bodies keep the standard 400 envelope.
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/auth/email/send-code", strings.NewReader(`{"email":"not-an-email","purpose":"register"}`))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid email, got %d", w.Code)
	}
}
