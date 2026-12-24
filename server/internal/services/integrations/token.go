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

	"golang.org/x/net/http/httpguts"
)

const (
	maxTokenAnswer = 64 << 10
	maxTokenBytes  = 16 << 10
	maxKeptTokens  = 2000             // connections, each with one token
	tokenTimeout   = 20 * time.Second // for one token request, however long the action may take
	tokenMargin    = time.Minute      // a token is renewed this long before it ends
	unknownLife    = 5 * time.Minute  // of a token whose answer names no lifetime
	maxTokenLife   = 24 * time.Hour
)

// tokens holds the access tokens of connections with OAuth 2.0 client credentials. They stay in the
// memory of this process and are never stored.
type tokens struct {
	mu   sync.Mutex
	kept map[string]*accessToken
}

type accessToken struct {
	version  uint          // of the connection
	turn     chan struct{} // held by the run that asks for a token, so that the others wait for it
	value    string
	until    time.Time
	failed   result // of the last request, for the runs that waited for it
	failedAt time.Time
}

func newTokens() *tokens { return &tokens{kept: map[string]*accessToken{}} }

// entry returns the token of a connection. A change of the connection raises its version, and then the
// token of the old sign-in is forgotten. A run that started before the change gets an entry of its own,
// which is not kept.
func (t *tokens) entry(id string, version uint) *accessToken {
	t.mu.Lock()
	defer t.mu.Unlock()
	kept := t.kept[id]
	if kept != nil && kept.version == version {
		return kept
	}
	entry := &accessToken{version: version, turn: make(chan struct{}, 1)}
	if kept != nil && kept.version > version {
		return entry
	}
	if kept == nil && len(t.kept) >= maxKeptTokens {
		for other := range t.kept { // any one: its next run gets a new token
			delete(t.kept, other)
			break
		}
	}
	t.kept[id] = entry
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

// get returns the token kept for a connection, or a new one. refused is a token that the external
// system no longer accepts.
func (t *tokens) get(ctx context.Context, client *http.Client, id string, version uint, auth Auth, secret, refused string) (string, result) {
	entry := t.entry(id, version)
	came := time.Now()
	select {
	case entry.turn <- struct{}{}:
		defer func() { <-entry.turn }()
	case <-ctx.Done():
		return "", result{failure: FailTimeout}
	}
	if entry.value != "" && entry.value != refused && time.Now().Before(entry.until) {
		return entry.value, result{}
	}
	// The request that this run waited for failed, and asking again would only add to the wait.
	if entry.failedAt.After(came) {
		return "", entry.failed
	}
	entry.value, entry.until = "", time.Time{}
	limited, cancel := context.WithTimeout(ctx, tokenTimeout)
	defer cancel()
	value, life, res := requestToken(limited, client, auth, secret)
	switch {
	case res.failure == "":
		entry.value, entry.until = value, time.Now().Add(life-tokenMargin)
	case ctx.Err() == nil: // otherwise only this run ended, which says nothing to the others
		entry.failed, entry.failedAt = res, time.Now()
	}
	return value, res
}

// drop forgets a refused token, unless another run has replaced it already.
func (t *tokens) drop(ctx context.Context, id string, version uint, refused string) {
	entry := t.entry(id, version)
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
	req.Header.Set("User-Agent", userAgent)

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
	if decodeJSON(body, &answer) != nil || answer.AccessToken == "" ||
		len(answer.AccessToken) > maxTokenBytes || !httpguts.ValidHeaderFieldValue(answer.AccessToken) {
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
