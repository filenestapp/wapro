package extension

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func TestInvitationAnswers(t *testing.T) {
	h := NewAuthHandler(services.NewAuthService(nil, nil, nil, t.Name(), 0, 0, 0), i18n.NewManager("en"))
	engine := gin.New()
	engine.POST("/inspect", h.InspectInvitation)
	engine.POST("/accept", h.AcceptInvitation)
	for path, body := range map[string]string{
		"/inspect": `{"token":"unknown"}`,
		"/accept":  `{"token":"unknown","password":"password123","consent":true}`,
	} {
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
		if w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), "INVITATION_INVALID") {
			t.Errorf("%s: got %d %s", path, w.Code, w.Body)
		}
	}
	for _, tc := range []struct {
		err    error
		status int
		code   string
	}{
		{repositories.ErrDestinationFull, 402, "SEAT_LIMIT_REACHED"},
		{repositories.ErrEmailInUse, 409, "EMAIL_IN_USE"},
		{services.ErrConsentRequired, 400, "CONSENT_REQUIRED"},
		{services.ErrWeakPassword, 400, ""},
	} {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		h.writeInvitation(c, nil, tc.err)
		if w.Code != tc.status || !strings.Contains(w.Body.String(), tc.code) {
			t.Errorf("%v: got %d %s", tc.err, w.Code, w.Body)
		}
	}
}
