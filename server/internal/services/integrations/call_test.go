package integrations

import (
	"context"
	"crypto/tls"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/netguard"
)

// externalSystem starts a local server that answers for every host name.
func externalSystem(t *testing.T, handler http.HandlerFunc) *http.Transport {
	t.Helper()
	server := httptest.NewTLSServer(handler)
	t.Cleanup(server.Close)
	return &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: true}, // only this local server is ever reached
		DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
		},
	}
}

func testRequest(method string) *outgoing {
	target, _ := url.Parse("https://api.example.com/v1/orders")
	return &outgoing{method: method, url: target, query: url.Values{"q": {"a b"}}, header: http.Header{"X-Fixed": {"1"}}}
}

func callWith(t *testing.T, transport *http.Transport, method string, auth credentials) result {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return call(ctx, newClient(transport), testRequest(method), auth)
}

func TestSignIn(t *testing.T) {
	for name, test := range map[string]struct {
		auth  credentials
		check func(*http.Request) bool
	}{
		"none":   {credentials{authType: AuthNone}, func(r *http.Request) bool { return r.Header.Get("Authorization") == "" }},
		"header": {credentials{authType: AuthAPIKey, in: InHeader, name: "X-Api-Key", secret: "s"}, func(r *http.Request) bool { return r.Header.Get("X-Api-Key") == "s" }},
		"query":  {credentials{authType: AuthAPIKey, in: InQuery, name: "key", secret: "s&t"}, func(r *http.Request) bool { return r.URL.Query().Get("key") == "s&t" }},
		"bearer": {credentials{authType: AuthBearer, secret: "s"}, func(r *http.Request) bool { return r.Header.Get("Authorization") == "Bearer s" }},
		"basic": {credentials{authType: AuthBasic, username: "u", secret: "p:q"}, func(r *http.Request) bool {
			user, password, _ := r.BasicAuth()
			return user == "u" && password == "p:q"
		}},
	} {
		transport := externalSystem(t, func(w http.ResponseWriter, r *http.Request) {
			if !test.check(r) || r.URL.Path != "/v1/orders" || r.URL.Query().Get("q") != "a b" || r.Header.Get("X-Fixed") != "1" {
				w.WriteHeader(http.StatusTeapot)
			}
			io.WriteString(w, "fine")
		})
		if res := callWith(t, transport, "GET", test.auth); res.failure != "" || string(res.body) != "fine" {
			t.Errorf("%s: %+v", name, res)
		}
	}
}

func TestFailuresByStatus(t *testing.T) {
	for status, want := range map[int]string{200: "", 204: "", 304: FailRedirect, 400: FailRejected, 401: FailAuth, 403: FailAuth, 404: FailNotFound,
		409: FailRejected, 429: FailRateLimited, 500: FailUpstream} {
		transport := externalSystem(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(status) })
		if res := callWith(t, transport, "GET", credentials{}); res.failure != want || res.status != status || (want != "" && res.body != nil) {
			t.Errorf("%d: %+v", status, res)
		}
	}
}

func TestOnlyGetIsTriedAgain(t *testing.T) {
	for _, test := range []struct {
		method  string
		status  int
		calls   int32
		failure string
	}{{"GET", 503, 2, ""}, {"POST", 503, 1, FailUpstream}, {"GET", 500, 1, FailUpstream}, {"GET", 429, 1, FailRateLimited}} {
		var calls atomic.Int32
		transport := externalSystem(t, func(w http.ResponseWriter, _ *http.Request) {
			if calls.Add(1) == 1 {
				w.WriteHeader(test.status)
			}
		})
		if res := callWith(t, transport, test.method, credentials{}); res.failure != test.failure || calls.Load() != test.calls {
			t.Errorf("%s %d: %+v after %d calls", test.method, test.status, res, calls.Load())
		}
	}
	// A connection that breaks after the request was sent leaves a write unknown.
	for method, want := range map[string]int32{"GET": 2, "POST": 1} {
		var calls atomic.Int32
		transport := externalSystem(t, func(http.ResponseWriter, *http.Request) {
			calls.Add(1)
			panic(http.ErrAbortHandler)
		})
		if res := callWith(t, transport, method, credentials{}); res.failure != FailUnreachable || calls.Load() != want {
			t.Errorf("broken %s: %+v after %d calls", method, res, calls.Load())
		}
	}
}

// The HTTP client sends some requests again by itself when a connection it had kept breaks. The
// header that a request cannot have shows that this happens here.
func TestWritesAreSentOnceOverAKeptConnection(t *testing.T) {
	for _, test := range []struct {
		method, body, header string
		calls                int32
	}{{"POST", `{"a":1}`, "", 2}, {"POST", "", "", 2}, {"PUT", `{"a":1}`, "", 2}, {"PATCH", `{"a":1}`, "", 2}, {"DELETE", "", "", 2},
		{"POST", `{"a":1}`, "Idempotency-Key", 3}, {"DELETE", "", "X-Idempotency-Key", 3}} {
		var calls atomic.Int32
		var broken atomic.Value // the connection that broke
		transport := externalSystem(t, func(_ http.ResponseWriter, r *http.Request) {
			if body, _ := io.ReadAll(r.Body); string(body) != test.body {
				t.Errorf("%s: received %q", test.method, body)
			}
			switch calls.Add(1) {
			case 1:
				broken.Store(r.RemoteAddr)
			case 2:
				if broken.Load() != r.RemoteAddr {
					t.Errorf("%s: the connection was not kept", test.method)
				}
				panic(http.ErrAbortHandler)
			}
		})
		request := func() result {
			out := testRequest(test.method)
			if test.body != "" {
				out.body = []byte(test.body)
			}
			if test.header != "" {
				out.header.Set(test.header, "x")
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			return call(ctx, newClient(transport), out, credentials{})
		}
		if res := request(); res.failure != "" {
			t.Fatalf("first %s: %+v", test.method, res)
		}
		if res := request(); (res.failure == FailUnreachable) != (test.calls == 2) || calls.Load() != test.calls {
			t.Errorf("%s with %q: %+v after %d calls", test.method, test.header, res, calls.Load())
		}
	}
}

func TestRetryable(t *testing.T) {
	for _, failure := range []string{FailAuth, FailNotFound, FailRateLimited, FailRejected, FailUpstream, FailUnreachable, FailTimeout,
		FailBlocked, FailRedirect, FailAnswer, FailNoSecret} {
		passing := failure == FailUpstream || failure == FailUnreachable || failure == FailTimeout
		for _, method := range []string{"GET", "POST", "PUT", "PATCH", "DELETE"} {
			if want := failure == FailRateLimited || (passing && method == "GET"); retryable(failure, method) != want {
				t.Errorf("%s of a %s: want %v", failure, method, want)
			}
		}
	}
}

func TestRedirects(t *testing.T) {
	for name, test := range map[string]struct {
		method, to string
		status     int
		failure    string
		calls      int32
	}{
		"same host":      {"GET", "/moved", 302, "", 2},
		"write kept":     {"POST", "/moved", 307, "", 2},
		"write to read":  {"POST", "/moved", 302, FailRedirect, 1},
		"other host":     {"GET", "https://other.example.com/moved", 302, FailRedirect, 1},
		"other port":     {"GET", "https://api.example.com:8443/moved", 302, FailRedirect, 1},
		"without TLS":    {"GET", "http://api.example.com/moved", 302, FailRedirect, 1},
		"without an end": {"GET", "/v1/orders", 302, FailRedirect, maxRedirects + 1},
	} {
		var calls atomic.Int32
		transport := externalSystem(t, func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			if r.URL.Path != "/moved" {
				w.Header().Set("Location", test.to)
				w.WriteHeader(test.status)
			}
		})
		if res := callWith(t, transport, test.method, credentials{authType: AuthBearer, secret: "s"}); res.failure != test.failure || calls.Load() != test.calls {
			t.Errorf("%s: %+v after %d calls", name, res, calls.Load())
		}
	}
}

func TestNoRedirectWithTheKeyInTheAddress(t *testing.T) {
	for in, want := range map[string]int32{InQuery: 1, InHeader: 2} {
		var calls atomic.Int32
		transport := externalSystem(t, func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			if r.URL.Path != "/moved" {
				http.Redirect(w, r, "/moved", http.StatusFound)
			}
		})
		res := callWith(t, transport, "GET", credentials{authType: AuthAPIKey, in: in, name: "key", secret: "s"})
		if (res.failure == FailRedirect) != (in == InQuery) || calls.Load() != want {
			t.Errorf("%s: %+v after %d calls", in, res, calls.Load())
		}
	}
}

func TestLimitsOfACall(t *testing.T) {
	large := externalSystem(t, func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, strings.Repeat("a", maxAnswerBytes+1)) })
	if res := callWith(t, large, "GET", credentials{}); res.failure != FailAnswer {
		t.Errorf("large answer: %s", res.failure)
	}

	release := make(chan struct{})
	slow := externalSystem(t, func(http.ResponseWriter, *http.Request) { <-release })
	t.Cleanup(func() { close(release) })
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	if res := call(ctx, newClient(slow), testRequest("GET"), credentials{}); res.failure != FailTimeout {
		t.Errorf("slow answer: %s", res.failure)
	}

	blocked := &http.Transport{DialContext: func(context.Context, string, string) (net.Conn, error) { return nil, netguard.ErrBlocked }}
	if res := callWith(t, blocked, "GET", credentials{}); res.failure != FailBlocked {
		t.Errorf("blocked address: %s", res.failure)
	}
	local := testRequest("GET")
	local.url.Host = "127.0.0.1"
	if res := call(context.Background(), newClient(publicTransport()), local, credentials{}); res.failure != FailBlocked {
		t.Errorf("local address: %s", res.failure)
	}
}
