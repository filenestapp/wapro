package services

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func wantUnavailable(t *testing.T, name string, err error, want bool) {
	t.Helper()
	status, code, _, _, _ := AuthErrorPayload(err)
	if want && (status != http.StatusServiceUnavailable || code != "GOOGLE_UNAVAILABLE") {
		t.Errorf("%s: got %d %s (%v), want 503 GOOGLE_UNAVAILABLE", name, status, code, err)
	}
	if !want && (status != http.StatusUnauthorized || code != "GOOGLE_TOKEN_INVALID") {
		t.Errorf("%s: got %d %s (%v), want 401 GOOGLE_TOKEN_INVALID", name, status, code, err)
	}
}

func TestGoogleKeyOutageIsNotAnInvalidToken(t *testing.T) {
	private, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	token := func(kid string) string {
		tok := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{"exp": time.Now().Add(time.Hour).Unix()})
		tok.Header["kid"] = kid
		signed, err := tok.SignedString(private)
		if err != nil {
			t.Fatal(err)
		}
		return signed
	}
	stub := newJWKSStub(t, nil)
	verifier := NewJWTGoogleVerifier(stub.src, []string{"client"})
	verify := func(kid string) error {
		_, err := verifier.Verify(context.Background(), token(kid))
		return err
	}

	stub.fail()
	wantUnavailable(t, "no keys yet", verify("k1"), true)
	wantUnavailable(t, "no keys yet, before the next refresh", verify("k1"), true)
	wantUnavailable(t, "malformed token during an outage", func() error {
		_, err := verifier.Verify(context.Background(), "bogus")
		return err
	}(), false)

	stub.serve(jwk("k1"))
	stub.at(wantRetry)
	wantUnavailable(t, "bad signature", verify("k1"), false) // k1 is not the signing key
	wantUnavailable(t, "unknown key", verify("k2"), false)

	// Google may have added k2 since, but its keys cannot be read.
	stub.fail()
	stub.at(wantRetry + 2*time.Minute)
	wantUnavailable(t, "new key during an outage", verify("k2"), true)
	wantUnavailable(t, "new key, before the next refresh", verify("k2"), true)
	wantUnavailable(t, "cached key during an outage", verify("k1"), false)
}

func TestGoogleCodeExchangeOutage(t *testing.T) {
	for name, tc := range map[string]struct {
		status      int
		body        string
		unavailable bool
	}{
		"server error":      {500, `{"error":"internal_failure"}`, true},
		"gateway page":      {502, `<html>`, true},
		"too many requests": {429, `{}`, true},
		"cut answer":        {200, `{"id_token":"abc`, true},
		"refused code":      {400, `{"error":"invalid_grant"}`, false},
		"no ID token":       {200, `{"access_token":"x"}`, false},
	} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(tc.status)
			_, _ = w.Write([]byte(tc.body))
		}))
		exchanger := NewHTTPGoogleCodeExchanger("client", "")
		exchanger.tokenURL = server.URL
		_, err := exchanger.Exchange(context.Background(), "code", "verifier", "http://127.0.0.1:1234/")
		wantUnavailable(t, name, err, tc.unavailable)
		server.Close()
		if name == "server error" {
			_, err = exchanger.Exchange(context.Background(), "code", "verifier", "http://127.0.0.1:1234/")
			wantUnavailable(t, "unreachable", err, true)
		}
	}
	if errors.Is(ErrGoogleUnavailable, ErrGoogleTokenInvalid) {
		t.Fatal("the two errors must stay distinct")
	}
}
