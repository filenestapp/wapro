package middleware

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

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

func TestAuthResolverReadsQueryTokenOnlyOnWebSocketUpgrade(t *testing.T) {
	users := &resolverUsers{user: models.User{BaseModel: models.BaseModel{ID: 7}, Status: "active"}}
	auth := services.NewAuthService(users, nil, nil, t.Name(), time.Hour, time.Hour, 0)
	token, err := auth.GenerateToken(7, 0)
	if err != nil {
		t.Fatal(err)
	}
	engine := gin.New()
	accepted := func(c *gin.Context) { c.Status(http.StatusNoContent) }
	engine.GET("/api/ordinary", AuthResolver(auth), accepted)
	engine.GET("/api/ws", AuthResolver(auth), accepted)

	for _, tc := range []struct {
		name, target, header string
		want                 int
	}{
		{"header", "/api/ordinary", "Bearer " + token, http.StatusNoContent},
		{"query", "/api/ordinary?token=" + token, "", http.StatusUnauthorized},
		{"missing", "/api/ordinary", "", http.StatusUnauthorized},
		{"upgrade header", "/api/ws", "Bearer " + token, http.StatusNoContent},
		{"upgrade query", "/api/ws?token=" + token, "", http.StatusNoContent},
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
