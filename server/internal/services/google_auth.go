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
)

var (
	ErrGoogleTokenInvalid    = errors.New("google token invalid")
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

// HTTPGoogleKeySource fetches and caches Google's JWKS.
type HTTPGoogleKeySource struct {
	url         string
	client      *http.Client
	mu          sync.Mutex // guards keys, expires, lastRefresh; never held during network I/O
	keys        map[string]*rsa.PublicKey
	expires     time.Time
	lastRefresh time.Time
}

// minJWKSRefreshInterval bounds refreshes triggered by unknown key IDs while the cache is fresh.
const minJWKSRefreshInterval = time.Minute

// NewHTTPGoogleKeySource creates a key source for https://www.googleapis.com/oauth2/v3/certs.
func NewHTTPGoogleKeySource() *HTTPGoogleKeySource {
	return &HTTPGoogleKeySource{
		url:    "https://www.googleapis.com/oauth2/v3/certs",
		client: &http.Client{Timeout: 10 * time.Second},
	}
}

func (s *HTTPGoogleKeySource) Key(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	s.mu.Lock()
	now := time.Now()
	key, ok := s.keys[kid]
	fresh := now.Before(s.expires)
	if ok && fresh {
		s.mu.Unlock()
		return key, nil
	}
	// Bound outbound fetches: unknown kids on a fresh cache, and retries after a failed refresh,
	// may refresh at most once per minJWKSRefreshInterval. Hits never wait on network I/O because
	// the fetch below runs without holding the lock.
	if now.Sub(s.lastRefresh) < minJWKSRefreshInterval {
		s.mu.Unlock()
		if ok {
			// Expired cache but recently failed to refresh: keep using the last known key.
			return key, nil
		}
		return nil, errors.New("unknown key id")
	}
	s.lastRefresh = now
	s.mu.Unlock()

	keys, maxAge, err := s.fetch(ctx)
	if err != nil {
		if ok {
			return key, nil
		}
		return nil, err
	}

	s.mu.Lock()
	s.keys = keys
	s.expires = time.Now().Add(maxAge)
	s.mu.Unlock()

	key, ok = keys[kid]
	if !ok {
		return nil, errors.New("unknown key id")
	}
	return key, nil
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
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&doc); err != nil {
		return nil, 0, err
	}
	keys := make(map[string]*rsa.PublicKey, len(doc.Keys))
	for _, k := range doc.Keys {
		if k.Kty != "RSA" {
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
		keys[k.Kid] = &rsa.PublicKey{N: new(big.Int).SetBytes(nb), E: int(new(big.Int).SetBytes(eb).Int64())}
	}
	if len(keys) == 0 {
		return nil, 0, errors.New("google jwks: no keys")
	}
	return keys, parseMaxAge(resp.Header.Get("Cache-Control"), time.Hour), nil
}

func parseMaxAge(cacheControl string, fallback time.Duration) time.Duration {
	for _, part := range strings.Split(cacheControl, ",") {
		part = strings.TrimSpace(part)
		if strings.HasPrefix(part, "max-age=") {
			var secs int
			if _, err := fmt.Sscanf(strings.TrimPrefix(part, "max-age="), "%d", &secs); err == nil && secs > 0 {
				return time.Duration(secs) * time.Second
			}
		}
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
		return "", err
	}
	defer resp.Body.Close()
	var body struct {
		IDToken string `json:"id_token"`
		Error   string `json:"error"`
	}
	_ = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&body)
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
