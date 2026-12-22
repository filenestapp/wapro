package extension

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

// slowAnalysis sends a report that takes longer than the server-wide write timeout below.
type slowAnalysis struct{}

func (slowAnalysis) AnalyzeConversations(_ context.Context, _ services.AnalysisRequest, _ string, send func(string) error) error {
	for i := range 200 {
		if err := send(fmt.Sprintf("part-%d", i)); err != nil {
			return err
		}
		time.Sleep(2 * time.Millisecond)
	}
	return nil
}

// A report is streamed for longer than APP_WRITE_TIMEOUT allows an ordinary answer. The request
// logger wraps the response writer, as in production. Heartbeats come between the parts, so the
// race detector also covers the two of them writing to one response.
func TestAnalysisStreamOutlivesTheServerWriteTimeout(t *testing.T) {
	gin.SetMode(gin.TestMode)
	defer func(d time.Duration) { analysisHeartbeat = d }(analysisHeartbeat)
	analysisHeartbeat = time.Millisecond
	engine := gin.New()
	engine.Use(middleware.LoggingMiddleware(logger.New(logger.Config{Level: "ERROR"})))
	engine.POST("/analyze", NewAIAnalysisHandler(slowAnalysis{}, i18n.NewManager("en")).AnalyzeConversations)
	srv := httptest.NewUnstartedServer(engine)
	srv.Config.ReadTimeout, srv.Config.WriteTimeout = 200*time.Millisecond, 200*time.Millisecond
	srv.Start()
	defer srv.Close()

	body := `{"contacts":[{"id":"c"}],"messageCount":1,"promptId":"p","promptName":"n","promptContent":"c","messages":[{"id":"m"}]}`
	res, err := http.Post(srv.URL+"/analyze", "application/json", strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatalf("the report was cut off: %v: %q", err, raw)
	}
	var parts, heartbeats int
	events := strings.Split(strings.TrimSuffix(string(raw), "\n\n"), "\n\n")
	for _, event := range events {
		switch {
		case event == fmt.Sprintf("event: chunk\ndata: part-%d", parts):
			parts++
		case strings.HasPrefix(event, "event: heartbeat\ndata: {"):
			heartbeats++
		case !strings.HasPrefix(event, "event: start\n") && !strings.HasPrefix(event, "event: end\n"):
			t.Fatalf("damaged event %q", event)
		}
	}
	if parts != 200 || heartbeats == 0 || !strings.HasPrefix(events[len(events)-1], "event: end") {
		t.Fatalf("%d parts, %d heartbeats, last event %q", parts, heartbeats, events[len(events)-1])
	}
}
