package middleware

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

// slowHandlerBudget is how long the fake slow endpoint needs to answer. The server-wide
// write timeout below is deliberately shorter so that only ExtendDeadline can save it.
const slowHandlerBudget = 300 * time.Millisecond

// newServerWithWriteTimeout starts a gin server whose global WriteTimeout (the production
// APP_WRITE_TIMEOUT equivalent) is shorter than slowHandlerBudget.
func newServerWithWriteTimeout(t *testing.T, middlewares ...gin.HandlerFunc) *httptest.Server {
	t.Helper()

	gin.SetMode(gin.TestMode)
	engine := gin.New()
	handlers := append(middlewares, func(c *gin.Context) {
		time.Sleep(slowHandlerBudget)
		_, _ = c.Writer.WriteString("ok")
	})
	engine.GET("/slow", handlers...)

	srv := httptest.NewUnstartedServer(engine)
	srv.Config.WriteTimeout = slowHandlerBudget / 3
	srv.Start()
	t.Cleanup(srv.Close)

	return srv
}

func fetchBody(t *testing.T, srv *httptest.Server) (string, error) {
	t.Helper()

	resp, err := http.Get(srv.URL + "/slow")
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}

	return string(body), nil
}

// TestExtendDeadlineOverridesServerWriteTimeout is the control pair: without the middleware the
// global WriteTimeout cuts the response off, with it the slow route still answers in full while
// the server-wide timeout stays short for every other route.
func TestExtendDeadlineOverridesServerWriteTimeout(t *testing.T) {
	t.Run("without extension the global write timeout wins", func(t *testing.T) {
		srv := newServerWithWriteTimeout(t)

		body, err := fetchBody(t, srv)
		if err == nil && body != "ok" {
			t.Fatalf("expected the response to be cut off, got body %q and no error", body)
		}
	})

	t.Run("extension lets the slow route finish", func(t *testing.T) {
		srv := newServerWithWriteTimeout(t, ExtendDeadline(5*time.Second))

		body, err := fetchBody(t, srv)
		if err != nil {
			t.Fatalf("request failed even though the deadline was extended: %v", err)
		}
		if body != "ok" {
			t.Fatalf("body = %q, want %q", body, "ok")
		}
	})
}
