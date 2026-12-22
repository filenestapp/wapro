package websocket

import (
	"bytes"
	"encoding/json"
	"errors"
	stdlog "log"
	"strings"
	"sync"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// Every message goes through the real handler and Gin bridge, and nothing the client wrote may
// reach the standard log.
func TestMessageHandlingLogsNoClientContent(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(string(middleware.UserContextKey), &models.User{BaseModel: models.BaseModel{ID: 10}, TenantID: 1})
	})
	h := NewHandler(nil, r)
	r.GET("/api/contacts/:id", func(c *gin.Context) { c.JSON(200, gin.H{"name": "private-name"}) })
	r.POST("/api/auth/password/reset", func(c *gin.Context) { c.JSON(400, gin.H{"message": "private-reply"}) })
	r.POST("/api/panic", func(c *gin.Context) { panic(errors.New("private-panic")) })
	r.POST("/api/ws/whatsapp-command", h.SendWhatsAppCommandToUser)
	r.POST("/api/ws/task-push", h.SendTaskPushToUser)
	logger.SetRouteTemplates([]string{"/api/contacts/:id", "/api/auth/password/reset", "/api/panic", "/api/ws/whatsapp-command", "/api/ws/task-push"})

	var buf bytes.Buffer
	previous := stdlog.Writer()
	stdlog.SetOutput(&buf)
	defer stdlog.SetOutput(previous)

	client := NewClient(h.GetHub(), nil, "10")
	for _, raw := range []string{
		`{"private-broken`,
		`{"id":"private-id\ninjected","action":"GET:/api/contacts/6591234567@c.us?private-key","params":{"private-param":"private-value"}}`,
		`{"id":"private-id","action":"private-action/123456"}`,
		`{"id":"private-id","action":"POST:/api/auth/password/reset?code=123456","params":{"body":{"password":"private-password"}}}`,
		`{"id":"private-id","action":"POST:/api/panic","params":{"private-param":1}}`,
		`{"id":"private-id","action":"POST:/api/ws/whatsapp-command","params":{"userId":"10","namespace":"private-ns","function":"private-fn","params":{"chatId":"6591234567%40c.us"}}}`,
		`{"id":"private-id","action":"POST:/api/ws/whatsapp-command","params":{"userId":{"private":1}}}`,
		`{"id":"private-id","action":"POST:/api/ws/task-push","params":{"task":"private-task"}}`,
	} {
		h.handleMessage(client, []byte(raw))
		reply := string(<-client.Send)
		if strings.Contains(reply, "private-panic") {
			t.Fatalf("panic value sent to the client: %s", reply)
		}
	}
	out := buf.String()
	for _, s := range []string{"private-", "injected", "6591234567", "123456"} {
		if strings.Contains(out, s) {
			t.Fatalf("log contains %q: %s", s, out)
		}
	}
	for _, s := range []string{client.ID, "GET:/api/contacts/[id]", "POST:/api/auth/password/reset", "Panic recovered", "invalid JSON", "unexpected JSON type"} {
		if !strings.Contains(out, s) {
			t.Fatalf("log lost %q: %s", s, out)
		}
	}
}

func TestCloseReasonDropsPeerText(t *testing.T) {
	if got := closeReason(&websocket.CloseError{Code: 1008, Text: "private-text"}); got != "close code 1008" {
		t.Fatal(got)
	}
}

// Requests that finish while the client disconnects must get an error, never a panic.
func TestSendMessageDuringClose(t *testing.T) {
	hub := NewHub()
	for i := 0; i < 200; i++ {
		client := NewClient(hub, nil, "10")
		start := make(chan struct{})
		var wg sync.WaitGroup
		for j := 0; j < 8; j++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				_ = client.SendMessage(NewResponse("x", true, json.RawMessage(`{}`), ""))
			}()
		}
		wg.Add(1)
		go func() { defer wg.Done(); <-start; client.Close() }()
		close(start)
		wg.Wait()
		if err := client.SendMessage(NewResponse("x", true, nil, "")); err == nil {
			t.Fatal("sending to a closed client must fail")
		}
	}
}
