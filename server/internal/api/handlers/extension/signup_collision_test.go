package extension_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/handlers/admin"
	"github.com/wa-plus/wa-plus-extension/server/internal/api/handlers/extension"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// No exact account or Google subject. Only the signup reservation matches.
type collisionIdentity struct {
	repositories.AuthIdentityRepository
}

func (collisionIdentity) FindUsersByEmail(context.Context, string) ([]*models.User, error) {
	return nil, nil
}
func (collisionIdentity) FindAdminUsersByEmail(context.Context, string) ([]*models.AdminUser, error) {
	return nil, nil
}
func (collisionIdentity) FindUserByGoogleSub(context.Context, string) (*models.User, error) {
	return nil, nil
}
func (collisionIdentity) AttachEmailTaken(_ context.Context, email string, _ uint) (bool, error) {
	return email == "reserved@example.test", nil
}
func (collisionIdentity) IssueCode(context.Context, string, string, string, string, time.Time, time.Time, time.Duration) (time.Time, error) {
	return time.Time{}, nil
}

type fixtureGoogle struct{}

func (fixtureGoogle) Verify(context.Context, string) (*services.GoogleIdentity, error) {
	return &services.GoogleIdentity{Subject: "fixture", Email: "reserved@example.test"}, nil
}
func (fixtureGoogle) Exchange(context.Context, string, string, string) (string, error) {
	return "fixture", nil
}

type noNetworkMailer struct{}

func (noNetworkMailer) Send(context.Context, services.MailMessage) error { return nil }

func TestRegistrationCollisionResponses(t *testing.T) {
	auth := services.NewAuthService(nil, nil, nil, t.Name(), time.Hour, time.Hour, time.Minute)
	repo := collisionIdentity{}
	auth.SetIdentityRepository(repo)
	auth.SetGoogleAuth(fixtureGoogle{}, fixtureGoogle{})
	auth.SetEmailCodeService(services.NewEmailCodeService(repo, noNetworkMailer{}, t.Name()), true)
	h := extension.NewAuthHandler(auth, nil)
	r := gin.New()
	r.POST("/api/auth/register", h.Register)
	r.POST("/admin/register", admin.NewAdminBillingHandler(auth, nil, nil, nil).Register)
	r.POST("/api/auth/google", h.GoogleSignIn)
	r.POST("/api/auth/google/exchange", h.GoogleExchange)
	r.POST("/api/auth/email/send-code", h.SendEmailCode)
	post := func(path, body string, status int) string {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		r.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s: status %d, want %d", path, w.Code, status)
		}
		return w.Body.String()
	}
	const form = `{"email":"reserved@example.test","password":"example-pass"}`
	generic := post("/api/auth/register", form, http.StatusConflict)
	var response struct {
		Code int `json:"code"`
	}
	if err := json.Unmarshal([]byte(generic), &response); err != nil || response.Code != http.StatusConflict {
		t.Fatal("expected numeric conflict")
	}
	for path, body := range map[string]string{
		"/admin/register":           form,
		"/api/auth/google":          `{"idToken":"fixture"}`,
		"/api/auth/google/exchange": `{"code":"fixture","codeVerifier":"v","redirectUri":"http://localhost:53682/callback"}`,
	} {
		if post(path, body, http.StatusConflict) != generic {
			t.Errorf("%s: collision envelope differs", path)
		}
	}
	const codePath = "/api/auth/email/send-code"
	if post(codePath, `{"email":"reserved@example.test","purpose":"register"}`, 200) != post(codePath, `{"email":"unused@example.test","purpose":"register"}`, 200) {
		t.Error("send-code response depends on registration eligibility")
	}
}
