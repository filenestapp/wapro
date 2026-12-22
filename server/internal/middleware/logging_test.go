package middleware

import (
	"bytes"
	"errors"
	stdlog "log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

// The default logger writes to stdout and to LogDir, so the test reads the files back.
func TestRequestLogsCarryNoContent(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	log := logger.Initialize(logger.Config{Level: "DEBUG", EnableFile: true, LogDir: dir, Environment: "production"})

	r := gin.New()
	r.Use(RecoveryMiddleware(log), LoggingMiddleware(log))
	r.POST("/api/contacts/:id", func(c *gin.Context) {
		_ = c.Error(errors.New("write failed"))
		c.JSON(http.StatusConflict, gin.H{"code": "CONFLICT", "message": "private-reply"})
	})
	r.GET("/api/panic/:id", func(c *gin.Context) { panic("private-panic") })

	for _, req := range []*http.Request{
		httptest.NewRequest(http.MethodPost, "/api/contacts/6591234567@c.us?filter=private-query", strings.NewReader(`{"note":"private-note"}`)),
		httptest.NewRequest(http.MethodGet, "/api/panic/6591234567@c.us", nil),
		httptest.NewRequest(http.MethodGet, "/api/none/6591234567@c.us?token=private-query", nil),
	} {
		r.ServeHTTP(httptest.NewRecorder(), req)
	}

	var out strings.Builder
	files, _ := filepath.Glob(filepath.Join(dir, "*.log"))
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		out.Write(raw)
	}
	for _, s := range []string{"6591234567", "private-"} {
		if strings.Contains(out.String(), s) {
			t.Fatalf("log contains %q: %s", s, out.String())
		}
	}
	for _, s := range []string{"/api/contacts/:id", "code=CONFLICT", "note", "filter", "/api/none/[id]", "Panic recovered"} {
		if !strings.Contains(out.String(), s) {
			t.Fatalf("log lost %q: %s", s, out.String())
		}
	}
}

func TestGinDebugPrintDropsRedirectTargets(t *testing.T) {
	var buf bytes.Buffer
	stdlog.SetOutput(&buf)
	defer stdlog.SetOutput(os.Stderr)
	GinDebugPrint("redirecting request %d: %s --> %s", 301, "/a", "/a/?code=123456")
	if out := buf.String(); strings.Contains(out, "123456") || !strings.Contains(out, "301") {
		t.Fatal(out)
	}
}
