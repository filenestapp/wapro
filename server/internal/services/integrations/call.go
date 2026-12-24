package integrations

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/netguard"
)

// Reasons why a run failed, as the contract names them.
const (
	FailAuth        = "auth_failed"
	FailNotFound    = "not_found"
	FailRateLimited = "rate_limited"
	FailRejected    = "rejected"
	FailUpstream    = "upstream_error"
	FailUnreachable = "unreachable"
	FailTimeout     = "timeout"
	FailBlocked     = "blocked_address"
	FailRedirect    = "redirect_refused"
	FailAnswer      = "invalid_answer"
	FailNoSecret    = "sign_in_missing"
)

const (
	maxAnswerBytes = 5 << 20
	maxRedirects   = 3
	retryPause     = 500 * time.Millisecond
)

var errRedirect = errors.New("redirect refused")

type credentials struct {
	authType, in, name, username, secret string
	scheme                               string // word before an oauth2 token
}

func (c credentials) apply(req *http.Request) {
	switch c.authType {
	case AuthBearer:
		req.Header.Set("Authorization", "Bearer "+c.secret)
	case AuthOAuth2:
		req.Header.Set("Authorization", c.scheme+" "+c.secret)
	case AuthBasic:
		req.SetBasicAuth(c.username, c.secret)
	case AuthAPIKey:
		if c.in == InHeader {
			req.Header.Set(c.name, c.secret)
			return
		}
		query := req.URL.Query()
		query.Set(c.name, c.secret)
		req.URL.RawQuery = query.Encode()
	}
}

// client returns the client to send with. A redirect would drop a key that is in the address, so
// such a request follows none.
func (c credentials) client(client *http.Client) *http.Client {
	if c.authType != AuthAPIKey || c.in != InQuery {
		return client
	}
	strict := *client
	strict.CheckRedirect = func(*http.Request, []*http.Request) error { return errRedirect }
	return &strict
}

// newClient makes the client for all runs. dial is netguard.DialPublic outside of tests.
func newClient(transport *http.Transport) *http.Client {
	return &http.Client{
		Transport: transport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			first := via[0]
			// A redirect that turns a write into a GET would look like a success without a write.
			if len(via) > maxRedirects || req.URL.Scheme != "https" || !strings.EqualFold(req.URL.Host, first.URL.Host) ||
				req.Method != first.Method {
				return errRedirect
			}
			return nil
		},
	}
}

func publicTransport() *http.Transport {
	return &http.Transport{
		Proxy:                  nil, // the server's own proxy settings are not for addresses of users
		DialContext:            netguard.DialPublic,
		ForceAttemptHTTP2:      true,
		TLSHandshakeTimeout:    10 * time.Second,
		IdleConnTimeout:        60 * time.Second,
		MaxIdleConns:           100,
		MaxResponseHeaderBytes: 256 << 10,
	}
}

// result is the end of a run. failure is empty when the external system accepted the request.
type result struct {
	failure     string
	status      int // 0 without an answer
	body        []byte
	contentType string
}

func failureOf(status int) string {
	switch {
	case status >= 200 && status < 300:
		return ""
	case status >= 300 && status < 400:
		return FailRedirect
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		return FailAuth
	case status == http.StatusNotFound:
		return FailNotFound
	case status == http.StatusTooManyRequests:
		return FailRateLimited
	case status >= 500:
		return FailUpstream
	default:
		return FailRejected
	}
}

// call sends the request, and a GET once more after a passing failure. ctx carries the time limit
// for both tries. Errors of the HTTP client name the address, so they are never returned or logged.
func call(ctx context.Context, client *http.Client, out *outgoing, auth credentials) result {
	client = auth.client(client)
	res, passing := send(ctx, client, out, auth)
	if out.method != http.MethodGet || !passing {
		return res
	}
	select {
	case <-ctx.Done():
		return res
	case <-time.After(retryPause):
	}
	again, _ := send(ctx, client, out, auth)
	return again
}

func send(ctx context.Context, client *http.Client, out *outgoing, auth credentials) (res result, passing bool) {
	target := *out.url
	target.RawQuery = out.query.Encode()
	var body io.Reader
	if out.body != nil {
		body = bytes.NewReader(out.body)
	}
	req, err := http.NewRequestWithContext(ctx, out.method, target.String(), body)
	if err != nil {
		return result{failure: FailRejected}, false
	}
	req.Header = out.header.Clone()
	auth.apply(req)

	resp, err := client.Do(req)
	if err != nil {
		return result{failure: transportFailure(ctx, err)}, isConnectionError(ctx, err)
	}
	defer resp.Body.Close()
	res = result{failure: failureOf(resp.StatusCode), status: resp.StatusCode, contentType: resp.Header.Get("Content-Type")}
	if res.failure != "" {
		passing = resp.StatusCode == http.StatusBadGateway || resp.StatusCode == http.StatusServiceUnavailable ||
			resp.StatusCode == http.StatusGatewayTimeout
		return res, passing
	}
	res.body, err = io.ReadAll(io.LimitReader(resp.Body, maxAnswerBytes+1))
	switch {
	case err != nil:
		res.failure = transportFailure(ctx, err)
		return res, isConnectionError(ctx, err)
	case len(res.body) > maxAnswerBytes:
		res.failure = FailAnswer
	}
	return res, false
}

func transportFailure(ctx context.Context, err error) string {
	var urlErr *url.Error
	switch {
	case errors.Is(err, errRedirect):
		return FailRedirect
	case errors.Is(err, netguard.ErrBlocked):
		return FailBlocked
	case ctx.Err() != nil, errors.As(err, &urlErr) && urlErr.Timeout():
		return FailTimeout
	default:
		return FailUnreachable
	}
}

func isConnectionError(ctx context.Context, err error) bool {
	return ctx.Err() == nil && !errors.Is(err, errRedirect) && !errors.Is(err, netguard.ErrBlocked)
}
