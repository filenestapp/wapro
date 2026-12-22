package extension

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type panickingAnalysis struct{}

func (panickingAnalysis) AnalyzeConversations(context.Context, services.AnalysisRequest, string, func(string) error) error {
	panic("provider said: \"synthetic-key\"")
}

// runAnalysis calls the handler and returns the status, and the body followed by everything printed.
func runAnalysis(t *testing.T, service services.AIAnalysisService, sync bool) (int, string) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	h := NewAIAnalysisHandler(service, i18n.NewManager("en"))
	router := gin.New()
	router.POST("/stream", h.AnalyzeConversations)
	router.POST("/sync", h.AnalyzeConversationsSync)
	path := "/stream"
	if sync {
		path = "/sync"
	}

	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout := os.Stdout
	os.Stdout = w
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(
		`{"contacts":[{"id":"1","name":"n","phone":"p"}],"messageCount":1,"promptId":"p","promptName":"p","promptContent":"c","messages":[{"id":"m","body":"b"}]}`))
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(rec, req)
	os.Stdout = stdout
	w.Close()
	printed, _ := io.ReadAll(r)
	return rec.Code, rec.Body.String() + string(printed)
}

func TestAIProviderErrorsStayOnTheServer(t *testing.T) {
	for name, tc := range map[string]struct {
		status int
		body   string
		want   string // in the stream's error event
		text   bool   // the provider sent some text before failing
	}{
		"rejected key": {401, `{"error":{"message":"Incorrect API key provided: \"synthetic-key\""}}`, "AI service authentication failed", false},
		"error after some text": {200, "data: {\"choices\":[{\"delta\":{\"content\":\"first part\"}}]}\n\n" +
			"data: {\"error\":{\"message\":\"upstream synthetic-key\\nfailed\"}}\n\n", "AI analysis failed", true},
	} {
		t.Run(name, func(t *testing.T) {
			provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				if tc.status == 200 {
					w.Header().Set("Content-Type", "text/event-stream")
				}
				w.WriteHeader(tc.status)
				fmt.Fprint(w, tc.body)
			}))
			defer provider.Close()
			service := services.NewAIAnalysisService("synthetic-key", provider.URL, "m")

			_, stream := runAnalysis(t, service, false)
			if !strings.Contains(stream, "event: error\ndata: {\"error\":\""+tc.want+"\"}\n\n") {
				t.Errorf("no fixed error event in %s", stream)
			}
			if strings.Count(stream, "event: chunk") != map[bool]int{true: 1}[tc.text] {
				t.Errorf("the error was also sent as analysis text: %s", stream)
			}
			status, sync := runAnalysis(t, service, true)
			if tc.text {
				if status != 200 || !strings.Contains(sync, "first part") || !strings.Contains(sync, `"status":"partial"`) ||
					!strings.Contains(sync, "completed with errors: "+tc.want) {
					t.Errorf("unexpected partial result: %d %s", status, sync)
				}
			} else if status != 500 {
				t.Errorf("status = %d, want 500", status)
			}
			for _, out := range []string{stream, sync} {
				if strings.Contains(out, "synthetic-key") || strings.Contains(out, strings.TrimPrefix(provider.URL, "http://")) {
					t.Errorf("provider details left the server: %s", out)
				}
			}
		})
	}

	t.Run("panic", func(t *testing.T) {
		_, out := runAnalysis(t, panickingAnalysis{}, false)
		if strings.Contains(out, "synthetic-key") || !strings.Contains(out, "data: {\"error\":\"AI analysis failed\"}\n\n") {
			t.Errorf("unexpected output: %s", out)
		}
	})
}
