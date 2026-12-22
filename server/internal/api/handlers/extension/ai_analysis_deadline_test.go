package extension

import (
	"context"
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
	for _, part := range []string{"first ", "second ", "third"} {
		if err := send(part); err != nil {
			return err
		}
		time.Sleep(150 * time.Millisecond)
	}
	return nil
}

// A report is streamed for longer than APP_WRITE_TIMEOUT allows an ordinary answer. The request
// logger wraps the response writer, as in production.
func TestAnalysisStreamOutlivesTheServerWriteTimeout(t *testing.T) {
	gin.SetMode(gin.TestMode)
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
	if err != nil || !strings.Contains(string(raw), "data: third") || !strings.Contains(string(raw), "event: end") {
		t.Fatalf("the report was cut off: %v: %q", err, raw)
	}
}
