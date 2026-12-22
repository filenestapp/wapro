package services

import (
	"context"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

var (
	ErrGoogleTokenInvalid    = errors.New("google token invalid")
	ErrGoogleUnavailable     = errors.New("google sign-in is temporarily unavailable")
	ErrGoogleNotConfigured   = errors.New("google sign-in is not configured")
	ErrGoogleEmailUnverified = errors.New("google account email is not verified")
	ErrInvalidRedirectURI    = errors.New("redirect uri must be a loopback address")
)

// GoogleIdentity is the verified subset of a Google ID token.
type GoogleIdentity struct {
	Subject string
	Email   string
	Name    string
	Picture string
	Locale  string
	// HostedDomain is the Google Workspace domain (hd claim), empty for consumer accounts.
	HostedDomain string
}

// EmailOwnershipCurrent reports whether Google vouches that the account still controls the email
// now: true for Gmail addresses and Google Workspace accounts (hd claim). For other addresses
// email_verified only says the address was verified at some point.
func (g *GoogleIdentity) EmailOwnershipCurrent() bool {
	if g.HostedDomain != "" {
		return strings.HasSuffix(g.Email, "@"+strings.ToLower(g.HostedDomain))
	}
	return strings.HasSuffix(g.Email, "@gmail.com") || strings.HasSuffix(g.Email, "@googlemail.com")
}

// GoogleTokenVerifier validates Google ID tokens.
type GoogleTokenVerifier interface {
	Verify(ctx context.Context, idToken string) (*GoogleIdentity, error)
}

// GoogleCodeExchanger exchanges a PKCE authorization code for an ID token.
type GoogleCodeExchanger interface {
	Exchange(ctx context.Context, code, codeVerifier, redirectURI string) (string, error)
}

// GoogleKeySource returns the RSA public key for a key ID.
type GoogleKeySource interface {
	Key(ctx context.Context, kid string) (*rsa.PublicKey, error)
}

// JWTGoogleVerifier verifies ID tokens against Google's signing keys.
type JWTGoogleVerifier struct {
	keys      GoogleKeySource
	audiences map[string]struct{}
	now       func() time.Time
}

// NewJWTGoogleVerifier creates a verifier accepting the given OAuth client IDs as audience.
func NewJWTGoogleVerifier(keys GoogleKeySource, clientIDs []string) *JWTGoogleVerifier {
	aud := make(map[string]struct{}, len(clientIDs))
	for _, id := range clientIDs {
		if id = strings.TrimSpace(id); id != "" {
			aud[id] = struct{}{}
		}
	}
	return &JWTGoogleVerifier{keys: keys, audiences: aud, now: time.Now}
}

type googleClaims struct {
	Email         string      `json:"email"`
	EmailVerified interface{} `json:"email_verified"`
	Name          string      `json:"name"`
	Picture       string      `json:"picture"`
	Locale        string      `json:"locale"`
	HostedDomain  string      `json:"hd"`
	// AuthorizedBy is kept raw so a present null or non-string azp is rejected, not ignored.
	AuthorizedBy json.RawMessage `json:"azp"`
	jwt.RegisteredClaims
}

func (v *JWTGoogleVerifier) Verify(ctx context.Context, idToken string) (*GoogleIdentity, error) {
	if len(v.audiences) == 0 {
		return nil, ErrGoogleNotConfigured
	}
	claims := &googleClaims{}
	parser := jwt.NewParser(
		jwt.WithValidMethods([]string{"RS256"}),
		jwt.WithExpirationRequired(),
		jwt.WithTimeFunc(v.now),
		jwt.WithLeeway(30*time.Second),
	)
	_, err := parser.ParseWithClaims(idToken, claims, func(t *jwt.Token) (interface{}, error) {
		kid, _ := t.Header["kid"].(string)
		if kid == "" {
			return nil, errors.New("missing kid")
		}
		return v.keys.Key(ctx, kid)
	})
	if errors.Is(err, ErrGoogleUnavailable) {
		return nil, ErrGoogleUnavailable
	}
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrGoogleTokenInvalid, err)
	}
	if claims.Issuer != "accounts.google.com" && claims.Issuer != "https://accounts.google.com" {
		return nil, fmt.Errorf("%w: issuer", ErrGoogleTokenInvalid)
	}
	// Every audience, and the authorized party when present, must be one of our client IDs.
	audOK := len(claims.Audience) > 0
	for _, a := range claims.Audience {
		if _, ok := v.audiences[a]; !ok {
			audOK = false
			break
		}
	}
	if claims.AuthorizedBy != nil {
		var azp string
		if err := json.Unmarshal(claims.AuthorizedBy, &azp); err != nil {
			audOK = false
		} else if _, ok := v.audiences[azp]; !ok {
			audOK = false
		}
	}
	if !audOK {
		return nil, fmt.Errorf("%w: audience", ErrGoogleTokenInvalid)
	}
	if !validGoogleSubject(claims.Subject) || strings.TrimSpace(claims.Email) == "" {
		return nil, fmt.Errorf("%w: missing subject or email", ErrGoogleTokenInvalid)
	}
	verified := false
	switch val := claims.EmailVerified.(type) {
	case bool:
		verified = val
	case string:
		verified = strings.EqualFold(val, "true")
	}
	if !verified {
		return nil, ErrGoogleEmailUnverified
	}
	return &GoogleIdentity{
		Subject: claims.Subject,
		Email:   NormalizeEmail(claims.Email),
		Name:    claims.Name,
		Picture: claims.Picture,
		Locale:  claims.Locale,

		HostedDomain: claims.HostedDomain,
	}, nil
}

// HTTPGoogleKeySource fetches and caches Google's JWKS. Concurrent callers share one refresh.
type HTTPGoogleKeySource struct {
	url    string
	client *http.Client
	now    func() time.Time

	mu          sync.Mutex // guards the fields below; never held during network I/O
	keys        map[string]*rsa.PublicKey
	expires     time.Time
	retryAfter  time.Time    // no refresh before this after a failed one
	nextUnknown time.Time    // no refresh for an unknown key ID before this while the keys are fresh
	inflight    *jwksRefresh // refresh in progress, nil when idle
}

// jwksRefresh is one shared fetch. keys and err are written before done is closed.
type jwksRefresh struct {
	done chan struct{}
	keys map[string]*rsa.PublicKey
	err  error
}

const (
	// minJWKSRefreshInterval bounds refreshes triggered by unknown key IDs after a success.
	minJWKSRefreshInterval = time.Minute
	// jwksRetryInterval bounds retries after a failed refresh.
	jwksRetryInterval = 5 * time.Second
	// maxJWKSStale is how long an expired key is still accepted while Google cannot be reached.
	// After it, sign-in fails closed instead of trusting a key Google may have withdrawn.
	maxJWKSStale = 6 * time.Hour
	// maxJWKSAge caps the lifetime taken from Cache-Control.
	maxJWKSAge = 24 * time.Hour
	// minGoogleKeyBits is the smallest RSA key accepted.
	minGoogleKeyBits = 2048
	// jwksFetchTimeout bounds a shared refresh, which outlives the request that started it.
	jwksFetchTimeout = 10 * time.Second
	maxJWKSBytes     = 1 << 20
)

var (
	errUnknownGoogleKey = errors.New("unknown key id")
	errNoGoogleKeys     = errors.New("google published no usable signing keys")
	errGoogleKeysStale  = errors.New("google signing keys are unavailable")
)

// NewHTTPGoogleKeySource creates a key source for https://www.googleapis.com/oauth2/v3/certs.
func NewHTTPGoogleKeySource() *HTTPGoogleKeySource {
	return &HTTPGoogleKeySource{
		url:    "https://www.googleapis.com/oauth2/v3/certs",
		client: &http.Client{Timeout: jwksFetchTimeout},
		now:    time.Now,
	}
}

func (s *HTTPGoogleKeySource) Key(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	s.mu.Lock()
	now := s.now()
	key, known := s.keys[kid]
	if known && now.Before(s.expires) {
		s.mu.Unlock()
		return key, nil
	}
	expired := !now.Before(s.expires)
	refresh := s.inflight
	if refresh == nil && !now.Before(s.retryAfter) && (expired || !now.Before(s.nextUnknown)) {
		refresh = &jwksRefresh{done: make(chan struct{})}
		s.inflight = refresh
		// Detached from ctx: one caller giving up must not fail the others.
		go s.refresh(context.WithoutCancel(ctx), refresh)
	}
	s.mu.Unlock()

	if refresh == nil {
		if expired || now.Before(s.retryAfter) { // the last refresh has just failed
			return s.staleKey(kid, errGoogleKeysStale)
		}
		return nil, errUnknownGoogleKey
	}
	select {
	case <-refresh.done:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	if refresh.err != nil {
		return s.staleKey(kid, refresh.err)
	}
	if key, ok := refresh.keys[kid]; ok {
		return key, nil
	}
	return nil, errUnknownGoogleKey
}

// staleKey returns a cached key after a failed refresh. When there is none young enough, the error is
// ErrGoogleUnavailable with the cause: the token may be good, but it cannot be checked now.
// An expired key is only ever a fallback for a failure: Google may have withdrawn it. The age is
// checked now, not when the caller started waiting.
func (s *HTTPGoogleKeySource) staleKey(kid string, cause error) (*rsa.PublicKey, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if key, ok := s.keys[kid]; ok && s.now().Before(s.expires.Add(maxJWKSStale)) {
		return key, nil
	}
	return nil, fmt.Errorf("%w: %w", ErrGoogleUnavailable, cause)
}

func (s *HTTPGoogleKeySource) refresh(ctx context.Context, r *jwksRefresh) {
	ctx, cancel := context.WithTimeout(ctx, jwksFetchTimeout)
	defer cancel()
	keys, maxAge, err := s.fetch(ctx)

	s.mu.Lock()
	now := s.now()
	if err == nil {
		s.keys = keys
		s.expires = now.Add(maxAge)
		s.nextUnknown = now.Add(minJWKSRefreshInterval)
	} else {
		s.retryAfter = now.Add(jwksRetryInterval)
		if errors.Is(err, errNoGoogleKeys) {
			s.keys = nil // an answer, not an outage: every cached key is withdrawn
		}
	}
	r.keys, r.err = keys, err
	s.inflight = nil
	s.mu.Unlock()
	close(r.done)
	if err != nil {
		if errors.Is(err, errNoGoogleKeys) {
			logger.Error("Google signing key set has no usable key")
		} else {
			logger.Warn("Google signing key refresh failed", map[string]interface{}{"error": err})
		}
	}
}

func (s *HTTPGoogleKeySource) fetch(ctx context.Context) (map[string]*rsa.PublicKey, time.Duration, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.url, nil)
	if err != nil {
		return nil, 0, err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, 0, fmt.Errorf("google jwks: status %d", resp.StatusCode)
	}
	var doc struct {
		Keys []struct {
			Kid string `json:"kid"`
			Kty string `json:"kty"`
			N   string `json:"n"`
			E   string `json:"e"`
		} `json:"keys"`
	}
	// Unmarshal, unlike a decoder, refuses a cut or continued document.
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxJWKSBytes+1))
	if err != nil {
		return nil, 0, err
	}
	if len(body) > maxJWKSBytes {
		return nil, 0, errors.New("google jwks: response too large")
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		return nil, 0, err
	}
	if doc.Keys == nil {
		return nil, 0, errors.New("google jwks: not a key set")
	}
	keys := make(map[string]*rsa.PublicKey, len(doc.Keys))
	for _, k := range doc.Keys {
		if k.Kty == "" { // null, or not a key: the member is mandatory
			return nil, 0, errors.New("google jwks: malformed key entry")
		}
		if k.Kty != "RSA" || k.Kid == "" {
			continue
		}
		nb, err := base64.RawURLEncoding.DecodeString(k.N)
		if err != nil {
			continue
		}
		eb, err := base64.RawURLEncoding.DecodeString(k.E)
		if err != nil {
			continue
		}
		n, e := new(big.Int).SetBytes(nb), new(big.Int).SetBytes(eb)
		if n.BitLen() < minGoogleKeyBits || n.Bit(0) == 0 || e.BitLen() > 31 || e.Int64() < 3 || e.Bit(0) == 0 {
			continue
		}
		keys[k.Kid] = &rsa.PublicKey{N: n, E: int(e.Int64())}
	}
	if len(keys) == 0 {
		return nil, 0, errNoGoogleKeys
	}
	return keys, parseMaxAge(resp.Header.Get("Cache-Control"), time.Hour), nil
}

// parseMaxAge returns the max-age of a Cache-Control header, capped at maxJWKSAge. Zero is a valid
// lifetime. The fallback applies when the directive is missing or malformed.
func parseMaxAge(cacheControl string, fallback time.Duration) time.Duration {
	for _, part := range strings.Split(cacheControl, ",") {
		name, value, ok := strings.Cut(strings.TrimSpace(part), "=")
		if !ok || !strings.EqualFold(name, "max-age") {
			continue
		}
		secs, err := strconv.ParseUint(strings.Trim(value, `"`), 10, 64)
		switch {
		case errors.Is(err, strconv.ErrRange):
			return maxJWKSAge
		case err != nil:
			return fallback
		}
		return time.Duration(min(secs, uint64(maxJWKSAge/time.Second))) * time.Second
	}
	return fallback
}

// HTTPGoogleCodeExchanger exchanges desktop loopback PKCE codes at Google's token endpoint.
type HTTPGoogleCodeExchanger struct {
	clientID     string
	clientSecret string
	tokenURL     string
	client       *http.Client
}

// NewHTTPGoogleCodeExchanger creates an exchanger for the desktop OAuth client.
func NewHTTPGoogleCodeExchanger(clientID, clientSecret string) *HTTPGoogleCodeExchanger {
	return &HTTPGoogleCodeExchanger{
		clientID:     clientID,
		clientSecret: clientSecret,
		tokenURL:     "https://oauth2.googleapis.com/token",
		client:       &http.Client{Timeout: 15 * time.Second},
	}
}

// ValidateLoopbackRedirect accepts only http://127.0.0.1, http://[::1] or http://localhost redirect
// URIs with an explicit port and no user info or fragment.
func ValidateLoopbackRedirect(redirectURI string) error {
	u, err := url.Parse(redirectURI)
	if err != nil || u.Scheme != "http" || u.User != nil || u.Fragment != "" || u.RawFragment != "" || strings.Contains(redirectURI, "#") {
		return ErrInvalidRedirectURI
	}
	switch u.Hostname() {
	case "127.0.0.1", "::1", "localhost":
	default:
		return ErrInvalidRedirectURI
	}
	// Loopback redirects always carry the ephemeral port the desktop app listens on.
	n, err := strconv.Atoi(u.Port())
	if err != nil || n < 1 || n > 65535 {
		return ErrInvalidRedirectURI
	}
	return nil
}

func (e *HTTPGoogleCodeExchanger) Exchange(ctx context.Context, code, codeVerifier, redirectURI string) (string, error) {
	if e.clientID == "" {
		return "", ErrGoogleNotConfigured
	}
	form := url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"code_verifier": {codeVerifier},
		"redirect_uri":  {redirectURI},
		"client_id":     {e.clientID},
	}
	if e.clientSecret != "" {
		form.Set("client_secret", e.clientSecret)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, e.tokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := e.client.Do(req)
	if err != nil {
		logger.Warn("Google code exchange failed", map[string]interface{}{"error": err})
		return "", fmt.Errorf("%w: %w", ErrGoogleUnavailable, err)
	}
	defer resp.Body.Close()
	var body struct {
		IDToken string `json:"id_token"`
		Error   string `json:"error"`
	}
	decodeErr := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&body)
	// An overloaded or failing Google, or an answer cut on the way, says nothing about the code.
	if resp.StatusCode >= http.StatusInternalServerError || resp.StatusCode == http.StatusTooManyRequests ||
		(resp.StatusCode == http.StatusOK && decodeErr != nil) {
		logger.Warn("Google code exchange failed", map[string]interface{}{"status": resp.StatusCode})
		return "", fmt.Errorf("%w: code exchange answered %d", ErrGoogleUnavailable, resp.StatusCode)
	}
	if resp.StatusCode != http.StatusOK || body.IDToken == "" {
		return "", fmt.Errorf("%w: code exchange failed (%d %s)", ErrGoogleTokenInvalid, resp.StatusCode, body.Error)
	}
	return body.IDToken, nil
}

// validGoogleSubject accepts Google's subject format: 1-255 printable ASCII characters with no
// spaces (Google issues numeric strings). Spaces are rejected because MySQL PAD SPACE collations
// ignore trailing spaces when comparing.
func validGoogleSubject(sub string) bool {
	if sub == "" || len(sub) > 255 {
		return false
	}
	for i := 0; i < len(sub); i++ {
		if sub[i] <= 0x20 || sub[i] >= 0x7f {
			return false
		}
	}
	return true
}
