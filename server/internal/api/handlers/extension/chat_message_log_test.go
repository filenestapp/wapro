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
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type acceptingChatMessages struct {
	services.CloudChatMessageService
}

func (acceptingChatMessages) PushByUser(context.Context, *models.User, []services.CloudChatMessageUpsert) (map[string]string, error) {
	var result map[string]string
	return result, nil
}

// A message without an ID used to be printed as a whole.
func TestMessageSyncPrintsNoContent(t *testing.T) {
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
			`{"messages":[{"id":"`+id+`","chatId":"private-chat@c.us","body":"private words","content":"private words"}]}`))
		handler.PushByUser(c)
	}
	os.Stdout = stdout
	log.SetOutput(logOut)
	w.Close()
	out, err := io.ReadAll(r)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(out), "private") {
		t.Fatalf("message data was printed: %s", out)
	}
}
