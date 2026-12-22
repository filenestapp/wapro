package extension

import (
	"context"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type acceptingChatMessages struct {
	services.CloudChatMessageService
}

func (acceptingChatMessages) FindByMessageIDByUser(context.Context, *models.User, string) (*services.CloudChatMessageDTO, error) {
	return &services.CloudChatMessageDTO{}, nil
}

func (acceptingChatMessages) PushByUser(context.Context, *models.User, []services.CloudChatMessageUpsert) (map[string]string, error) {
	var result map[string]string
	return result, nil
}

// A message without an ID is printed only when content logging is switched on.
func TestMessageSyncPrintsContentOnlyWhenEnabled(t *testing.T) {
	defer logger.SetContentLogging(false)
	for _, enabled := range []bool{false, true} {
		logger.SetContentLogging(enabled)
		out := syncOutput(t)
		if strings.Contains(out, "private") != enabled {
			t.Fatalf("content logging %v printed: %s", enabled, out)
		}
		if strings.Contains(out, "secret-") || !strings.Contains(out, "1 of 1 messages without an ID") {
			t.Fatalf("content logging %v printed: %s", enabled, out)
		}
	}
}

func syncOutput(t *testing.T) string {
	t.Helper()
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, logOut := os.Stdout, log.Writer()
	os.Stdout = w
	log.SetOutput(w)
	defer func() { os.Stdout = stdout; log.SetOutput(logOut) }()

	handler := NewChatMessageSyncHandler(acceptingChatMessages{}, i18n.NewManager("en"))
	for _, id := range []string{"", "private-id"} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Set(string(middleware.UserContextKey), &models.User{BaseModel: models.BaseModel{ID: 7}})
		c.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(
			`{"messages":[{"id":"`+id+`","chatId":"private-chat@c.us","body":"private words","extra":{"token":"secret-1"},"quoteMsg":{"id":"q1","body":"x","extra":{"password":"secret-2"}}}]}`))
		handler.PushByUser(c)
	}
	os.Stdout = stdout
	log.SetOutput(logOut)
	w.Close()
	out, err := io.ReadAll(r)
	if err != nil {
		t.Fatal(err)
	}
	return string(out)
}
