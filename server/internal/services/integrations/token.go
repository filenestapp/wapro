package integrations

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	maxTokenAnswer = 64 << 10
	tokenMargin    = time.Minute     // a token is renewed this long before it ends
	unknownLife    = 5 * time.Minute // of a token whose answer names no lifetime
	maxTokenLife   = 24 * time.Hour
)

// tokens holds the access tokens of connections with OAuth 2.0 client credentials. They stay in the
// memory of this process and are never stored.
type tokens struct {
	mu   sync.Mutex
	kept map[string]*accessToken
}

type accessToken struct {
	turn  chan struct{} // held by the run that asks for a token, so that the others wait for it
	value string
	until time.Time
}

func newTokens() *tokens { return &tokens{kept: map[string]*accessToken{}} }

func (t *tokens) entry(key string) *accessToken {
	t.mu.Lock()
	defer t.mu.Unlock()
	entry := t.kept[key]
	if entry == nil {
		entry = &accessToken{turn: make(chan struct{}, 1)}
		t.kept[key] = entry
	}
	return entry
}

// purge forgets tokens that have ended. One that is being asked for is left alone.
func (t *tokens) purge(now time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()
	for key, entry := range t.kept {
		select {
		case entry.turn <- struct{}{}:
			if !now.Before(entry.until) {
				delete(t.kept, key)
			}
			<-entry.turn
		default:
		}
	}
}

// get returns the token kept under key, or a new one. refused is a token that the external system
// no longer accepts.
func (t *tokens) get(ctx context.Context, client *http.Client, key string, auth Auth, secret, refused string) (string, result) {
	entry := t.entry(key)
	select {
	case entry.turn <- struct{}{}:
		defer func() { <-entry.turn }()
	case <-ctx.Done():
		return "", result{failure: FailTimeout}
	}
	if entry.value != "" && entry.value != refused && time.Now().Before(entry.until) {
		return entry.value, result{}
	}
	entry.value, entry.until = "", time.Time{}
	value, life, res := requestToken(ctx, client, auth, secret)
	if res.failure == "" {
		entry.value, entry.until = value, time.Now().Add(life-tokenMargin)
	}
	return value, res
}

// drop forgets a refused token, unless another run has replaced it already.
func (t *tokens) drop(ctx context.Context, key, refused string) {
	entry := t.entry(key)
	select {
	case entry.turn <- struct{}{}:
		if entry.value == refused {
			entry.value, entry.until = "", time.Time{}
		}
		<-entry.turn
	case <-ctx.Done():
	}
}

// requestToken asks the sign-in address for a token. Its answer and status are never passed on: they
// can hold sign-in data and say nothing about the request of the action.
func requestToken(ctx context.Context, client *http.Client, auth Auth, secret string) (string, time.Duration, result) {
	form := url.Values{}
	for name, value := range auth.Params {
		form.Set(name, value)
	}
	form.Set("grant_type", "client_credentials")
	form.Set("client_id", auth.ClientID)
	form.Set("client_secret", secret)
	if auth.Scope != "" {
		form.Set("scope", auth.Scope)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, auth.TokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return "", 0, result{failure: FailAuth}
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")

	// The form holds the client secret, so no redirect is followed.
	strict := *client
	strict.CheckRedirect = func(*http.Request, []*http.Request) error { return errRedirect }
	resp, err := strict.Do(req)
	if err != nil {
		return "", 0, result{failure: transportFailure(ctx, err)}
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusTooManyRequests:
		return "", 0, result{failure: FailRateLimited}
	case resp.StatusCode >= 500:
		return "", 0, result{failure: FailUpstream}
	case resp.StatusCode < 200 || resp.StatusCode >= 300:
		return "", 0, result{failure: FailAuth}
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxTokenAnswer))
	if err != nil {
		return "", 0, result{failure: transportFailure(ctx, err)}
	}
	var answer struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   any    `json:"expires_in"` // some systems send it as a text
	}
	// A refusal can also come with status 200, and then there is no token.
	if decodeJSON(body, &answer) != nil || answer.AccessToken == "" || !validHeader("Authorization", auth.Scheme+" "+answer.AccessToken) {
		return "", 0, result{failure: FailAuth}
	}
	return answer.AccessToken, lifetime(answer.ExpiresIn), result{}
}

func lifetime(expiresIn any) time.Duration {
	var text string
	switch value := expiresIn.(type) {
	case json.Number:
		text = value.String()
	case string:
		text = value
	}
	seconds, err := strconv.ParseFloat(text, 64)
	if err != nil || !(seconds > 0) {
		return unknownLife
	}
	if seconds > maxTokenLife.Seconds() {
		return maxTokenLife
	}
	return time.Duration(seconds * float64(time.Second))
}
