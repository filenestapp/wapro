package middleware

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// resolverUsers is the smallest user repository AuthService needs to issue and
// check a token.
type resolverUsers struct {
	repositories.UserRepository
	user models.User
}

func (r *resolverUsers) FindByID(_ context.Context, id uint) (*models.User, error) {
	if id != r.user.ID {
		return nil, errors.New("unknown fixture user")
	}
	user := r.user
	return &user, nil
}

func TestRequestAuthTokenSources(t *testing.T) {
	for _, tc := range []struct {
		name, header, query string
		ordinary, upgrade   string
	}{
		{"bearer header wins", "Bearer header-token", "query-token", "header-token", "header-token"},
		{"bare header wins", "header-token", "query-token", "header-token", "header-token"},
		{"query is ignored by ordinary routes", "", "query-token", "", "query-token"},
		{"nothing to read", "", "", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodGet, "/?token="+tc.query, nil)
			c.Request.Header.Set("Authorization", tc.header)
			if got := RequestAuthToken(c); got != tc.ordinary {
				t.Errorf("RequestAuthToken returned %q, want %q", got, tc.ordinary)
			}
			if got := RequestWebSocketAuthToken(c); got != tc.upgrade {
				t.Errorf("RequestWebSocketAuthToken returned %q, want %q", got, tc.upgrade)
			}
		})
	}
}

type failedTenants struct {
	repositories.TenantRepository
	err error
}

func (r failedTenants) FindByID(context.Context, uint) (*models.Tenant, error) { return nil, r.err }

type failedUsers struct {
	repositories.UserRepository
	err error
}

func (r failedUsers) FindByID(context.Context, uint) (*models.User, error) { return nil, r.err }

func TestAuthResolverTellsAFailedReadFromAnInvalidToken(t *testing.T) {
	secret := t.Name()
	issuer := services.NewAuthService(&resolverUsers{user: models.User{BaseModel: models.BaseModel{ID: 7}, Status: "active"}}, nil, nil, secret, time.Hour, time.Hour, 0)
	valid, err := issuer.GenerateToken(7, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, token string
		err         error
		want        int
		message     string
	}{
		{"read fails", valid, errors.New("connection lost"), http.StatusInternalServerError, "Something went wrong. Please try again later."},
		{"account missing", valid, gorm.ErrRecordNotFound, http.StatusUnauthorized, "error.auth.invalidToken"},
		{"token invalid", "not a token", errors.New("connection lost"), http.StatusUnauthorized, "error.auth.invalidToken"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			engine := gin.New()
			engine.POST("/", AuthResolver(services.NewAuthService(failedUsers{err: tc.err}, nil, nil, secret, time.Hour, time.Hour, 0)), func(*gin.Context) { t.Error("handler reached") })
			req := httptest.NewRequest(http.MethodPost, "/", nil)
			req.Header.Set("Authorization", "Bearer "+tc.token)
			rec := httptest.NewRecorder()
			engine.ServeHTTP(rec, req)
			var body struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if rec.Code != tc.want || body.Code != tc.want || body.Message != tc.message {
				t.Errorf("got %d %s, want %d", rec.Code, rec.Body, tc.want)
			}
		})
	}
}

func TestAuthResolverTellsAFailedWorkspaceReadFromAMissingWorkspace(t *testing.T) {
	users := &resolverUsers{user: models.User{BaseModel: models.BaseModel{ID: 7}, TenantID: 3, Status: "active"}}
	for _, tc := range []struct {
		err  error
		want int
	}{
		{errors.New("connection lost"), http.StatusInternalServerError},
		{gorm.ErrRecordNotFound, http.StatusUnauthorized},
	} {
		auth := services.NewAuthService(users, failedTenants{err: tc.err}, nil, t.Name(), time.Hour, time.Hour, 0)
		token, err := auth.GenerateToken(7, 3)
		if err != nil {
			t.Fatal(err)
		}
		engine := gin.New()
		engine.GET("/", AuthResolver(auth), func(*gin.Context) { t.Error("handler reached") })
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		if rec.Code != tc.want {
			t.Errorf("%v: got %d %s, want %d", tc.err, rec.Code, rec.Body, tc.want)
		}
	}
}

func TestAuthResolverReadsQueryTokenOnlyOnWebSocketUpgrade(t *testing.T) {
	users := &resolverUsers{user: models.User{BaseModel: models.BaseModel{ID: 7}, Status: "active"}}
	auth := services.NewAuthService(users, nil, nil, t.Name(), time.Hour, time.Hour, 0)
	token, err := auth.GenerateToken(7, 0)
	if err != nil {
		t.Fatal(err)
	}
	engine := gin.New()
	accepted := func(c *gin.Context) { c.Status(http.StatusNoContent) }
	for _, route := range []string{"/api/ordinary", "/api/ws", "/ws", "/api/ws/pending", "/ws/pending"} {
		engine.GET(route, AuthResolver(auth), accepted)
	}

	for _, tc := range []struct {
		name, target, header string
		want                 int
	}{
		{"header", "/api/ordinary", "Bearer " + token, http.StatusNoContent},
		{"query", "/api/ordinary?token=" + token, "", http.StatusUnauthorized},
		{"missing", "/api/ordinary", "", http.StatusUnauthorized},
		{"upgrade header", "/api/ws", "Bearer " + token, http.StatusNoContent},
		{"upgrade query", "/api/ws?token=" + token, "", http.StatusNoContent},
		{"alias upgrade header", "/ws", "Bearer " + token, http.StatusNoContent},
		{"alias upgrade query", "/ws?token=" + token, "", http.StatusNoContent},
		{"pending header", "/api/ws/pending", "Bearer " + token, http.StatusNoContent},
		{"pending query", "/api/ws/pending?token=" + token, "", http.StatusUnauthorized},
		{"alias pending header", "/ws/pending", "Bearer " + token, http.StatusNoContent},
		{"alias pending query", "/ws/pending?token=" + token, "", http.StatusUnauthorized},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tc.target, nil)
			if tc.header != "" {
				req.Header.Set("Authorization", tc.header)
			}
			rec := httptest.NewRecorder()
			engine.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Errorf("%s answered %d, want %d: %s", tc.name, rec.Code, tc.want, rec.Body.String())
			}
		})
	}
}
