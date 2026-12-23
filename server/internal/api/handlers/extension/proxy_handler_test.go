package extension

import (
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func TestValidateProxyURLBlocksInternalTargets(t *testing.T) {
	blocked := []string{
		"http://127.0.0.1/admin",
		"http://169.254.169.254/latest/meta-data/",
		"http://10.0.0.5:8080/internal",
		"http://192.168.1.1/",
		"http://172.16.0.1/",
		"http://localhost:6379/",
		"file:///etc/passwd",
		"gopher://127.0.0.1:6379/_INFO",
	}

	for _, raw := range blocked {
		if err := validateProxyURL(raw); err == nil {
			t.Fatalf("expected validateProxyURL to reject %q", raw)
		}
	}

	if err := validateProxyURL("https://api.example.com/webhook"); err != nil {
		t.Fatalf("expected valid public HTTPS URL to pass, got: %v", err)
	}
}

func TestIsBlockedProxyIP(t *testing.T) {
	if !isBlockedProxyIP(net.ParseIP("169.254.169.254")) {
		t.Fatalf("expected AWS/GCP metadata IP to be blocked")
	}
	if !isBlockedProxyIP(net.ParseIP("100.64.0.1")) {
		t.Fatalf("expected CGNAT IP to be blocked")
	}
	if isBlockedProxyIP(net.ParseIP("93.184.216.34")) {
		t.Fatalf("expected public IP to be allowed")
	}
}

func TestProxyHandlerRejectsBlockedURL(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	h := NewProxyHandler()
	r.POST("/api/proxy", h.ProxyRequest)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/proxy", strings.NewReader(`{"url":"http://169.254.169.254/latest/meta-data/","method":"GET"}`))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)

	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for blocked metadata URL, got %d (%s)", w.Code, w.Body.String())
	}
}

// proxyTo sends one proxy request to a target served by the given handler.
func proxyTo(t *testing.T, target http.HandlerFunc) *httptest.ResponseRecorder {
	t.Helper()
	upstream := httptest.NewServer(target)
	t.Cleanup(upstream.Close)
	gin.SetMode(gin.TestMode)
	h := &ProxyHandler{httpClient: &http.Client{Transport: redirectTo{upstream.URL}}}
	r := gin.New()
	r.POST("/api/proxy", h.ProxyRequest)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/proxy",
		strings.NewReader(`{"url":"https://target.example/hook?api_key=private-key","method":"POST","body":{}}`)))
	return w
}

// redirectTo sends requests for any host to a local test server, which the proxy itself refuses.
type redirectTo struct{ base string }

func (r redirectTo) RoundTrip(req *http.Request) (*http.Response, error) {
	local, err := http.NewRequest(req.Method, r.base+req.URL.RequestURI(), req.Body)
	if err != nil {
		return nil, err
	}
	local.Header = req.Header
	return http.DefaultTransport.RoundTrip(local)
}

func TestProxyReportsTargetErrorsAsFailures(t *testing.T) {
	for _, status := range []int{http.StatusNotModified, http.StatusUnauthorized, http.StatusNotFound, http.StatusInternalServerError} {
		w := proxyTo(t, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(status)
			if status != http.StatusNotModified {
				_, _ = w.Write([]byte(`{"message":"internal text of the target"}`))
			}
		})
		body := w.Body.String()
		if w.Code != http.StatusBadGateway || !strings.Contains(body, `"code":502`) || !strings.Contains(body, `"upstreamStatus":`+strconv.Itoa(status)) {
			t.Fatalf("status %d was not reported as a failure: %d %s", status, w.Code, body)
		}
		if strings.Contains(body, "internal text") {
			t.Fatalf("the target's text reached the caller: %s", body)
		}
	}
}

func TestProxyKeepsSuccessfulAnswers(t *testing.T) {
	w := proxyTo(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"message":"hello"}`))
	})
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"code":0`) || !strings.Contains(w.Body.String(), "hello") {
		t.Fatalf("a 201 answer changed: %d %s", w.Code, w.Body.String())
	}
}

func TestProxyErrorOmitsTargetURL(t *testing.T) {
	w := proxyTo(t, func(w http.ResponseWriter, _ *http.Request) {
		conn, _, _ := w.(http.Hijacker).Hijack()
		_ = conn.Close()
	})
	if w.Code != http.StatusBadGateway || strings.Contains(w.Body.String(), "private-key") {
		t.Fatalf("unexpected answer for a broken connection: %d %s", w.Code, w.Body.String())
	}
}

func TestProxyWaitsAsLongAsThePanel(t *testing.T) {
	if got := newSafeProxyHTTPClient().Timeout; got != 5*time.Minute {
		t.Fatalf("proxy timeout = %s", got)
	}
}
