package extension

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type oneTenant struct{ repositories.TenantRepository }

func (oneTenant) FindByID(context.Context, uint) (*models.Tenant, error) {
	return &models.Tenant{IsActive: true}, nil
}

type refusedBinding struct {
	repositories.UserRepository
	err error
}

func (r refusedBinding) WithWhatsAppSeatLock(context.Context, *models.User, func(repositories.UserRepository, *models.User, bool) error) error {
	return r.err
}

func TestBindWhatsAppAsksForAFurtherSeat(t *testing.T) {
	limit := 5
	for _, tc := range []struct {
		err  error
		want string
	}{
		{&services.SeatConfirmationError{SeatsUsed: 2, SeatLimit: &limit}, `"seatLimit":5,"seatsUsed":2}`},
		{&services.SeatConfirmationError{SeatsUsed: 2}, `to continue.","seatsUsed":2}`},
	} {
		h := NewAuthHandler(services.NewAuthService(refusedBinding{err: tc.err}, oneTenant{}, nil, t.Name(), 0, 0, 0), nil)
		engine := gin.New()
		engine.Use(func(c *gin.Context) {
			c.Set(string(middleware.UserContextKey), &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Role: "owner"})
		})
		engine.POST("/bind", h.BindWhatsApp)
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/bind", strings.NewReader(`{"externalId":"6580001111@c.us"}`)))
		if w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), `"code":"SEAT_CONFIRMATION_REQUIRED"`) || !strings.Contains(w.Body.String(), tc.want) {
			t.Errorf("got %d %s", w.Code, w.Body)
		}
	}
}

type accountReads struct {
	repositories.UserRepository
	user *models.User
	err  error
}

func (r accountReads) FindByID(context.Context, uint) (*models.User, error) { return r.user, r.err }
func (r accountReads) FindForLogin(context.Context, string) (*models.User, error) {
	return r.user, r.err
}

type workspaceReads struct {
	repositories.TenantRepository
	tenant *models.Tenant
	err    error
}

func (r workspaceReads) FindByID(context.Context, uint) (*models.Tenant, error) {
	return r.tenant, r.err
}

// A failed read is a server error. Only a definite answer refuses the workspace or the token.
func TestSignInAnswersAFailedReadAsAServerError(t *testing.T) {
	gin.SetMode(gin.TestMode)
	hash, err := bcrypt.GenerateFromPassword([]byte("password1"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	user := &models.User{BaseModel: models.BaseModel{ID: 1}, TenantID: 1, Email: "owner@example.test", Password: string(hash), Role: "owner", Status: "active"}
	account := accountReads{user: user}
	failed := errors.New("read users: connection lost")
	inactive := workspaceReads{tenant: &models.Tenant{}}
	const number, login = `{"externalId":"6580001111@c.us"}`, `{"email":"owner@example.test","password":"password1"}`

	for _, tc := range []struct {
		name, path, body string
		users            repositories.UserRepository
		tenants          repositories.TenantRepository
		want             int
	}{
		{"bind, workspace read fails", "/bind", number, account, workspaceReads{err: failed}, 500},
		{"bind, write fails", "/bind", number, refusedBinding{err: failed}, oneTenant{}, 500},
		{"bind, workspace inactive", "/bind", number, account, inactive, 403},
		{"bind, no number", "/bind", `{"externalId":" "}`, account, oneTenant{}, 400},
		{"bind, longest number", "/bind", `{"externalId":"` + strings.Repeat("1", 191) + `"}`, refusedBinding{err: services.ErrTenantInactive}, oneTenant{}, 403},
		{"bind, longest number, two bytes each", "/bind", `{"externalId":"` + strings.Repeat("é", 191) + `"}`, refusedBinding{err: services.ErrTenantInactive}, oneTenant{}, 403},
		{"bind, longest number with spaces around it", "/bind", `{"externalId":"  ` + strings.Repeat("1", 191) + `  "}`, refusedBinding{err: services.ErrTenantInactive}, oneTenant{}, 403},
		{"bind, number too long", "/bind", `{"externalId":"` + strings.Repeat("1", 192) + `"}`, refusedBinding{err: services.ErrTenantInactive}, oneTenant{}, 400},
		{"bind, no account", "/bind", number, refusedBinding{err: services.ErrUserNotFound}, oneTenant{}, 400},
		{"bind, no workspace", "/bind-without-workspace", number, account, oneTenant{}, 400},
		{"login, workspace read fails", "/login", login, account, workspaceReads{err: failed}, 500},
		{"login, account read fails", "/login", login, accountReads{err: failed}, oneTenant{}, 500},
		{"login, workspace inactive", "/login", login, account, inactive, 403},
		{"login, no account", "/login", login, accountReads{err: gorm.ErrRecordNotFound}, oneTenant{}, 401},
		{"refresh, workspace read fails", "/refresh", "", account, workspaceReads{err: failed}, 500},
		{"refresh, account read fails", "/refresh", "", accountReads{err: failed}, oneTenant{}, 500},
		{"refresh, workspace inactive", "/refresh", "", account, inactive, 401},
		{"refresh, no account", "/refresh", "", accountReads{err: gorm.ErrRecordNotFound}, oneTenant{}, 401},
		{"refresh, token invalid", "/refresh", "not a token", account, oneTenant{}, 401},
		{"refresh, works", "/refresh", "", account, workspaceReads{tenant: &models.Tenant{IsActive: true}}, 200},
	} {
		t.Run(tc.name, func(t *testing.T) {
			token, _, err := services.NewAuthService(account, oneTenant{}, nil, "secret", time.Hour, time.Hour, time.Minute).GenerateTokenWithExpiry(1, 1)
			if err != nil {
				t.Fatal(err)
			}
			if tc.path == "/refresh" && tc.body != "" {
				token = tc.body
			}
			h := NewAuthHandler(services.NewAuthService(tc.users, tc.tenants, nil, "secret", time.Hour, time.Hour, time.Minute), i18n.NewManager("en"))
			engine := gin.New()
			engine.Use(func(c *gin.Context) { c.Set(string(middleware.UserContextKey), user) })
			engine.POST("/bind", h.BindWhatsApp)
			engine.POST("/bind-without-workspace", func(c *gin.Context) {
				c.Set(string(middleware.UserContextKey), &models.User{BaseModel: models.BaseModel{ID: 1}})
			}, h.BindWhatsApp)
			engine.POST("/login", h.Login)
			engine.POST("/refresh", h.RefreshToken)
			req := httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(tc.body))
			req.Header.Set("Authorization", "Bearer "+token)
			w := httptest.NewRecorder()
			engine.ServeHTTP(w, req)
			if w.Code != tc.want || strings.Contains(w.Body.String(), "connection lost") {
				t.Fatalf("got %d %s, want %d", w.Code, w.Body, tc.want)
			}
		})
	}
}
