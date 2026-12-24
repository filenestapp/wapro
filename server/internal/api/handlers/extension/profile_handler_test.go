package extension

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func TestUpdateProfileErrors(t *testing.T) {
	auth := services.NewAuthService(nil, nil, nil, t.Name(), time.Hour, time.Hour, time.Minute)
	auth.SetIdentityRepository(struct {
		repositories.AuthIdentityRepository
	}{})
	h := NewAuthHandler(auth, nil)
	for _, tc := range []struct {
		role, body string
		status     int
		code       string
	}{
		{"user", `{"displayName":"Ana"}`, http.StatusForbidden, `"code":"OWNER_REQUIRED"`},
		{"owner", `{}`, http.StatusBadRequest, `"code":400`},
		{"owner", `{"displayName":" "}`, http.StatusBadRequest, `"code":400`},
		{"owner", `[]`, http.StatusBadRequest, `"code":400`},
		{"owner", `{"workspaceName":"` + strings.Repeat("n", 256) + `"}`, http.StatusBadRequest, `"code":"NAME_TOO_LONG"`},
	} {
		engine := gin.New()
		engine.Use(func(c *gin.Context) {
			c.Set(string(middleware.UserContextKey), &models.User{TenantID: 1, Role: tc.role, Email: "ana@wapro.test"})
		})
		engine.PUT("/profile", h.UpdateProfile)
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, httptest.NewRequest(http.MethodPut, "/profile", strings.NewReader(tc.body)))
		if w.Code != tc.status || !strings.Contains(w.Body.String(), tc.code) {
			t.Errorf("%s %.40s: got %d %s", tc.role, tc.body, w.Code, w.Body.String())
		}
	}
}
