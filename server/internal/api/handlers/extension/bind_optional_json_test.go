package extension

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestBindOptionalJSON(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for body, wantErr := range map[string]bool{
		``:                  false,
		`{"locale":"zh"}`:   false,
		`{"locale":"zh"} `:  false,
		`{"locale":"zh"}}`:  true,
		`{"locale":"zh"}{}`: true,
		`{"locale":"zh"}]`:  true,
		`{"locale":`:        true,
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest("POST", "/", strings.NewReader(body))
		var req AccountVerificationSendRequest
		err := bindOptionalJSON(c, &req)
		if (err != nil) != wantErr {
			t.Errorf("body %q: err=%v, wantErr=%v", body, err, wantErr)
		}
	}
}
