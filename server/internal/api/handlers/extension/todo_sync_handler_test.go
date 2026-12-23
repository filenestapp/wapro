package extension

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type slowTodos struct {
	services.CloudTodoService
	asked time.Time
}

func (s *slowTodos) ListTodosByUserAndSince(context.Context, *models.User, time.Time) ([]services.TodoDTO, error) {
	s.asked = time.Now()
	time.Sleep(5 * time.Millisecond)
	return nil, nil
}

func TestTodoPullAnswersTheTimeBeforeTheQuery(t *testing.T) {
	todos := &slowTodos{}
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Set(string(middleware.UserContextKey), &models.User{})
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	NewTodoSyncHandler(todos, i18n.NewManager("en")).PullByUser(c)
	var body struct {
		Data struct {
			ServerTime time.Time `json:"serverTime"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Data.ServerTime.IsZero() || body.Data.ServerTime.After(todos.asked) {
		t.Fatalf("%s, query at %s", rec.Body.String(), todos.asked)
	}
}
