package extension

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type usedCampaignID struct{ services.CloudCampaignService }

func (usedCampaignID) CreateByUser(context.Context, *models.User, services.CloudCampaignDTO) (*services.CloudCampaignDTO, error) {
	return nil, services.ErrCampaignIDUsed
}

func TestCreateCampaignWithUsedID(t *testing.T) {
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Set(string(middleware.UserContextKey), &models.User{})
	c.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"id":"same","name":"Campaign"}`))
	NewCampaignHandler(usedCampaignID{}, nil, i18n.NewManager("en")).CreateByUser(c)
	if recorder.Code != http.StatusConflict || !strings.Contains(recorder.Body.String(), `"code":409`) {
		t.Fatalf("%d %s", recorder.Code, recorder.Body)
	}
}
