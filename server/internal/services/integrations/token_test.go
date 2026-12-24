package integrations

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func oauthConnection(t *testing.T) *models.IntegrationConnection {
	t.Helper()
	row := &models.IntegrationConnection{ID: "con_1", Version: 1}
	if err := describe(row, ConnectionInput{Name: "CRM", BaseURL: "https://api.example.com/v1", Auth: Auth{Type: AuthOAuth2,
		TokenURL: "https://accounts.example.com/oauth/token", ClientID: "client", Scope: "a.READ,b.READ", Scheme: "Example-token",
		Params: map[string]string{"org": "Org.7"}}}); err != nil {
		t.Fatal(err)
	}
	return row
}

// tokenSystem gives out the tokens t1, t2 and so on, and answers requests with the handler.
func tokenSystem(t *testing.T, asked *atomic.Int32, answer http.HandlerFunc) *Service {
	t.Helper()
	service := &Service{tokens: newTokens()}
	service.client = newClient(externalSystem(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Host != "accounts.example.com" {
			answer(w, r)
			return
		}
		body, _ := io.ReadAll(r.Body)
		form, _ := url.ParseQuery(string(body))
		if r.Method != "POST" || r.URL.RawQuery != "" || form.Encode() !=
			"client_id=client&client_secret=top%26secret&grant_type=client_credentials&org=Org.7&scope=a.READ%2Cb.READ" {
			t.Errorf("token request %s %s", r.Method, form.Encode())
		}
		fmt.Fprintf(w, `{"access_token":"t%d","expires_in":3600,"token_type":"Bearer"}`, asked.Add(1))
	}))
	return service
}

func sendWith(service *Service, row *models.IntegrationConnection, method string) result {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return service.send(ctx, row, testRequest(method), "top&secret")
}

func TestATokenIsKeptUntilItEnds(t *testing.T) {
	var asked atomic.Int32
	service := tokenSystem(t, &asked, func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, r.Header.Get("Authorization")) })
	row := oauthConnection(t)
	expect := func(want string) {
		t.Helper()
		if res := sendWith(service, row, "GET"); res.failure != "" || string(res.body) != want {
			t.Fatalf("got %+v %s, want %s", res, res.body, want)
		}
	}
	var all sync.WaitGroup
	for range 10 {
		all.Go(func() { expect("Example-token t1") })
	}
	all.Wait()
	service.tokens.purge(time.Now())
	expect("Example-token t1")

	service.tokens.kept["con_1:1"].until = time.Now().Add(-time.Second)
	expect("Example-token t2")
	row.Version++ // the connection was changed
	expect("Example-token t3")

	service.tokens.purge(time.Now().Add(time.Hour))
	if len(service.tokens.kept) != 0 {
		t.Errorf("kept %d ended tokens", len(service.tokens.kept))
	}
}

func TestATokenRefusedEarly(t *testing.T) {
	for _, test := range []struct {
		method, failure string
		sent, asked     int32
	}{{"GET", "", 2, 2}, {"POST", FailAuth, 1, 1}, {"DELETE", FailAuth, 1, 1}} {
		var asked, sent atomic.Int32
		service := tokenSystem(t, &asked, func(w http.ResponseWriter, r *http.Request) {
			sent.Add(1)
			if r.Header.Get("Authorization") == "Example-token t1" {
				w.WriteHeader(http.StatusUnauthorized)
			}
		})
		row := oauthConnection(t)
		if res := sendWith(service, row, test.method); res.failure != test.failure || sent.Load() != test.sent || asked.Load() != test.asked {
			t.Errorf("%s: %+v, sent %d times with %d tokens", test.method, res, sent.Load(), asked.Load())
		}
		// Either way the next run has a token that works.
		if res := sendWith(service, row, test.method); res.failure != "" || asked.Load() != 2 {
			t.Errorf("%s again: %+v with %d tokens", test.method, res, asked.Load())
		}
	}
	// A system that refuses every token gets one more try, not a loop.
	var asked, sent atomic.Int32
	service := tokenSystem(t, &asked, func(w http.ResponseWriter, _ *http.Request) { sent.Add(1); w.WriteHeader(http.StatusUnauthorized) })
	if res := sendWith(service, oauthConnection(t), "GET"); res.failure != FailAuth || sent.Load() != 2 || asked.Load() != 2 {
		t.Errorf("%+v, sent %d times with %d tokens", res, sent.Load(), asked.Load())
	}
}

func TestTokenAnswers(t *testing.T) {
	for name, test := range map[string]struct {
		status  int
		body    string
		failure string
		life    time.Duration
	}{
		"number":           {200, `{"access_token":"t","expires_in":3600}`, "", time.Hour},
		"text":             {200, `{"access_token":"t","expires_in":"3600"}`, "", time.Hour},
		"no lifetime":      {200, `{"access_token":"t"}`, "", unknownLife},
		"long lifetime":    {200, `{"access_token":"t","expires_in":1e30}`, "", maxTokenLife},
		"refused with 200": {200, `{"error":"invalid_client"}`, FailAuth, 0},
		"no JSON":          {200, `<html>`, FailAuth, 0},
		"line break":       {200, `{"access_token":"t\nX: y"}`, FailAuth, 0},
		"refused":          {400, `{"error":"invalid_client"}`, FailAuth, 0},
		"too many":         {429, ``, FailRateLimited, 0},
		"broken":           {503, ``, FailUpstream, 0},
	} {
		client := newClient(externalSystem(t, func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(test.status)
			io.WriteString(w, test.body)
		}))
		value, life, res := requestToken(context.Background(), client, authOf(oauthConnection(t)), "s")
		if res.failure != test.failure || life != test.life || (value == "t") != (test.failure == "") || res.status != 0 || res.body != nil {
			t.Errorf("%s: %q %v %+v", name, value, life, res)
		}
	}
	// The secret is not sent on, not even within the same host.
	var calls atomic.Int32
	client := newClient(externalSystem(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		http.Redirect(w, r, "/other", http.StatusTemporaryRedirect)
	}))
	if _, _, res := requestToken(context.Background(), client, authOf(oauthConnection(t)), "s"); res.failure != FailRedirect || calls.Load() != 1 {
		t.Errorf("redirect: %+v after %d calls", res, calls.Load())
	}
	// Private addresses are refused as for any other request.
	auth := authOf(oauthConnection(t))
	auth.TokenURL = "https://127.0.0.1/token"
	if _, _, res := requestToken(context.Background(), newClient(publicTransport()), auth, "s"); res.failure != FailBlocked {
		t.Errorf("private address: %+v", res)
	}
}

func TestWaitingForATokenEndsWithTheRun(t *testing.T) {
	kept := newTokens()
	kept.entry("a").turn <- struct{}{} // another run is asking
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if _, res := kept.get(ctx, nil, "a", Auth{}, "", ""); res.failure != FailTimeout {
		t.Errorf("got %+v", res)
	}
}

func TestCheckOAuth2(t *testing.T) {
	valid := func() Auth {
		return Auth{Type: AuthOAuth2, TokenURL: " https://accounts.example.com/token/ ", ClientID: " id ", In: InQuery, Name: "x", Username: "y"}
	}
	got, err := checkAuth(valid())
	if err != nil || got.TokenURL != "https://accounts.example.com/token/" || got.ClientID != "id" || got.Scheme != "Bearer" ||
		got.In+got.Name+got.Username != "" || got.Params != nil {
		t.Errorf("got %+v, %v", got, err)
	}
	for name, change := range map[string]func(*Auth){
		"no address":      func(a *Auth) { a.TokenURL = "" },
		"http":            func(a *Auth) { a.TokenURL = "http://accounts.example.com/token" },
		"private address": func(a *Auth) { a.TokenURL = "https://10.0.0.1/token" },
		"query":           func(a *Auth) { a.TokenURL += "?a=b" },
		"no client":       func(a *Auth) { a.ClientID = " " },
		"scheme":          func(a *Auth) { a.Scheme = "a b" },
		"scope":           func(a *Auth) { a.Scope = "a\nb" },
		"long scope":      func(a *Auth) { a.Scope = strings.Repeat("a", 1001) },
		"secret in param": func(a *Auth) { a.Params = map[string]string{"Client_Secret": "x"} },
		"param name":      func(a *Auth) { a.Params = map[string]string{"a b": "x"} },
		"empty param":     func(a *Auth) { a.Params = map[string]string{"a": ""} },
	} {
		auth := valid()
		change(&auth)
		if _, err := checkAuth(auth); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}
