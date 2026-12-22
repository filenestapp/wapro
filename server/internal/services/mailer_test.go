package services

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// mailerLog receives what the standard logger prints during one test.
type mailerLog struct {
	mu  sync.Mutex
	buf strings.Builder
}

func captureMailerLog(t *testing.T) *mailerLog {
	t.Helper()
	l := &mailerLog{}
	previous := log.Writer()
	log.SetOutput(l)
	t.Cleanup(func() { log.SetOutput(previous) })
	return l
}

func (l *mailerLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

func (l *mailerLog) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.String()
}

func TestResendMailerSendsTheContractedRequest(t *testing.T) {
	type received struct {
		method        string
		path          string
		authorization string
		contentType   string
		body          map[string]any
	}
	const from = "WAPro <no-reply@example.test>"
	for _, tc := range []struct {
		name, replyTo, html, wantPath string
	}{
		{name: "with reply-to and HTML", replyTo: "support@example.test", html: "<p>Your code: 123456</p>", wantPath: "/emails"},
		{name: "without optional fields", wantPath: "/emails"},
		{name: "base path with a trailing slash", replyTo: "support@example.test", wantPath: "/api/emails"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			requests := make(chan received, 1)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				raw, _ := io.ReadAll(r.Body)
				var body map[string]any
				_ = json.Unmarshal(raw, &body)
				requests <- received{r.Method, r.URL.Path, r.Header.Get("Authorization"), r.Header.Get("Content-Type"), body}
				// Any 2xx is a delivery; the provider also answers 202.
				w.WriteHeader(http.StatusAccepted)
			}))
			defer server.Close()
			baseURL := server.URL
			if tc.wantPath != "/emails" {
				baseURL += "/api/"
			}
			message := MailMessage{To: "owner@example.test", Subject: "Your WAPro verification code", Text: "Your code: 123456", HTML: tc.html}
			if err := NewResendMailer("placeholder", from, tc.replyTo, baseURL).Send(context.Background(), message); err != nil {
				t.Fatalf("Send: %v", err)
			}
			var got received
			select {
			case got = <-requests:
			case <-time.After(5 * time.Second):
				t.Fatal("the provider received no request")
			}
			if got.method != http.MethodPost || got.path != tc.wantPath || got.authorization != "Bearer placeholder" || got.contentType != "application/json" {
				t.Fatalf("unexpected request line: %+v", got)
			}
			if got.body["from"] != from || !reflect.DeepEqual(got.body["to"], []any{message.To}) || got.body["subject"] != message.Subject || got.body["text"] != message.Text {
				t.Fatalf("unexpected payload: %v", got.body)
			}
			for key, value := range map[string]string{"html": tc.html, "reply_to": tc.replyTo} {
				sent, present := got.body[key]
				if present != (value != "") || present && sent != value {
					t.Fatalf("%s = %v (present %t), want %q", key, sent, present, value)
				}
			}
			wantFields := 4
			for _, value := range []string{tc.html, tc.replyTo} {
				if value != "" {
					wantFields++
				}
			}
			// Nothing else is sent: no header, tag or identifier the provider did not ask for.
			if len(got.body) != wantFields {
				t.Fatalf("unexpected payload fields: %v", got.body)
			}
		})
	}
}

func TestResendMailerRefusesToFollowARedirect(t *testing.T) {
	// 302 would turn the request into a GET; 307 and 308 would repeat the body, which holds the
	// recipient and the code.
	for _, status := range []int{http.StatusFound, http.StatusTemporaryRedirect, http.StatusPermanentRedirect} {
		t.Run(strconv.Itoa(status), func(t *testing.T) {
			var asked, redirected atomic.Int32
			second := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { redirected.Add(1) }))
			defer second.Close()
			first := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				asked.Add(1)
				http.Redirect(w, r, second.URL+"/emails", status)
			}))
			defer first.Close()

			err := NewResendMailer("placeholder", "no-reply@example.test", "", first.URL).Send(context.Background(), MailMessage{To: "owner@example.test", Subject: "Your WAPro verification code", Text: "Your code: 123456"})
			if err == nil || err.Error() != "resend: status "+strconv.Itoa(status) {
				t.Fatalf("a redirect must fail with its status only, got %v", err)
			}
			if asked.Load() != 1 || redirected.Load() != 0 {
				t.Fatalf("requests: %d to the provider, %d to the redirect target", asked.Load(), redirected.Load())
			}
		})
	}
}

func TestResendMailerReportsOnlyTheStatus(t *testing.T) {
	const recipient, code = "owner@example.test", "654321"
	for _, tc := range []struct {
		name   string
		status int
		body   string
		want   string
	}{
		{name: "accepted", status: http.StatusOK, body: `{"id":"synthetic"}`},
		{name: "rejected", status: http.StatusUnprocessableEntity, body: `{"message":"rejected ` + recipient + ` with ` + code + `"}`, want: "resend: status 422"},
		{name: "server error with a long body", status: http.StatusBadGateway, body: `{"echo":"` + strings.Repeat("x", 8192) + recipient + code + `"}`, want: "resend: status 502"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.body)
			}))
			defer server.Close()
			err := NewResendMailer("placeholder", "no-reply@example.test", "", server.URL).Send(context.Background(), MailMessage{To: recipient, Subject: "Your WAPro verification code", Text: "Your code: " + code})
			if tc.want == "" {
				if err != nil {
					t.Fatalf("Send: %v", err)
				}
				return
			}
			if err == nil || err.Error() != tc.want {
				t.Fatalf("got %v, want %q", err, tc.want)
			}
			for _, secret := range []string{recipient, code, "rejected", "echo"} {
				if strings.Contains(err.Error(), secret) {
					t.Fatalf("the error carries %q: %v", secret, err)
				}
			}
		})
	}
}

func TestResendMailerStopsWhenTheContextEnds(t *testing.T) {
	var requests atomic.Int32
	arrived, release := make(chan struct{}), make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		if requests.Add(1) == 1 {
			close(arrived)
		}
		// The provider answers only once the test lets it.
		<-release
	}))
	defer server.Close()
	defer close(release)
	mailer := NewResendMailer("placeholder", "no-reply@example.test", "", server.URL)

	// A context that is already over fails before anything is sent.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := mailer.Send(ctx, MailMessage{To: "owner@example.test"}); !errors.Is(err, context.Canceled) {
		t.Fatalf("got %v, want context.Canceled", err)
	}
	if requests.Load() != 0 {
		t.Fatal("a request was sent although its context was over")
	}

	// A context that ends mid-flight returns the call instead of waiting for the provider.
	ctx, cancel = context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- mailer.Send(ctx, MailMessage{To: "owner@example.test"}) }()
	select {
	case <-arrived:
	case <-time.After(5 * time.Second):
		t.Fatal("the request never reached the provider")
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("got %v, want context.Canceled", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Send kept waiting after its context ended")
	}
}

func TestLogMailerRevealsTheBodyOnlyWhenAllowed(t *testing.T) {
	const address, code = "owner@example.test", "123456"
	message := MailMessage{To: address, Subject: "Your WAPro verification code", Text: "Your code: " + code}
	for _, reveal := range []bool{false, true} {
		t.Run(strconv.FormatBool(reveal), func(t *testing.T) {
			out := captureMailerLog(t)
			if err := NewLogMailer(reveal).Send(context.Background(), message); err != nil {
				t.Fatalf("Send: %v", err)
			}
			logged := out.String()
			if !strings.Contains(logged, "[mail:log-only] to="+address) || !strings.Contains(logged, "subject="+strconv.Quote(message.Subject)) {
				t.Fatalf("missing recipient or subject: %s", logged)
			}
			if strings.Contains(logged, message.Text) != reveal || strings.Contains(logged, code) != reveal {
				t.Fatalf("body visibility with revealBody=%t: %s", reveal, logged)
			}
			if reveal != strings.Contains(logged, "body=") || reveal == strings.Contains(logged, "body hidden") {
				t.Fatalf("unexpected note with revealBody=%t: %s", reveal, logged)
			}
		})
	}
}
