package services

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// The limits are written out here, so changing a constant fails a test.
const (
	wantStale = 6 * time.Hour
	wantRetry = 5 * time.Second
)

// testModulus is an odd 2048-bit number. The key source only checks its shape.
var testModulus = base64.RawURLEncoding.EncodeToString(
	new(big.Int).Add(new(big.Int).Lsh(big.NewInt(1), 2047), big.NewInt(1)).Bytes())

func jwk(kid string) string {
	return fmt.Sprintf(`{"kid":%q,"kty":"RSA","n":%q,"e":"AQAB"}`, kid, testModulus)
}

type jwksReply struct {
	status       int
	cacheControl string
	keys         string
}

// jwksStub is a local stand-in for Google's certs endpoint. It never leaves the machine.
type jwksStub struct {
	hits  atomic.Int32
	reply atomic.Pointer[jwksReply]
	src   *HTTPGoogleKeySource
	clock atomic.Int64
	onHit atomic.Value           // func() called for every request
	body  atomic.Pointer[string] // replaces the whole response body
}

func (s *jwksStub) serve(keys string) {
	s.reply.Store(&jwksReply{http.StatusOK, "public, max-age=3600", keys})
}
func (s *jwksStub) fail()              { s.reply.Store(&jwksReply{status: http.StatusServiceUnavailable}) }
func (s *jwksStub) at(d time.Duration) { s.clock.Store(int64(d)) }

// newJWKSStub starts a stub that serves k1. With a gate, responses wait until it is closed.
func newJWKSStub(t *testing.T, gate <-chan struct{}) *jwksStub {
	t.Helper()
	stub := &jwksStub{src: NewHTTPGoogleKeySource()}
	stub.serve(jwk("k1"))
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		stub.hits.Add(1)
		if f, ok := stub.onHit.Load().(func()); ok {
			f()
		}
		if gate != nil {
			select {
			case <-gate:
			case <-r.Context().Done():
				return
			}
		}
		reply := stub.reply.Load()
		w.Header().Set("Cache-Control", reply.cacheControl)
		w.WriteHeader(reply.status)
		if body := stub.body.Load(); body != nil {
			fmt.Fprint(w, *body)
			return
		}
		fmt.Fprintf(w, `{"keys":[%s]}`, reply.keys)
	}))
	t.Cleanup(server.Close)
	start := time.Now()
	stub.src.url = server.URL
	stub.src.now = func() time.Time { return start.Add(time.Duration(stub.clock.Load())) }
	return stub
}

func (s *jwksStub) key(t *testing.T, kid string) error {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_, err := s.src.Key(ctx, kid)
	return err
}

func (s *jwksStub) mustKey(t *testing.T, kid string) {
	t.Helper()
	if err := s.key(t, kid); err != nil {
		t.Fatalf("key %s: %v", kid, err)
	}
}

// waitingContext reports when Key starts waiting on it.
type waitingContext struct {
	context.Context
	waiting chan<- struct{}
}

func (c waitingContext) Done() <-chan struct{} {
	select {
	case c.waiting <- struct{}{}:
	default:
	}
	return c.Context.Done()
}

func TestGoogleKeysColdStartSharesOneFetch(t *testing.T) {
	gate := make(chan struct{})
	stub := newJWKSStub(t, gate)
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()

	const callers = 20
	waiting := make(chan struct{}, callers+1)
	arrive := func() {
		t.Helper()
		select {
		case <-waiting:
		case <-ctx.Done():
			t.Fatal("caller never waited for the refresh")
		}
	}
	// The caller that starts the refresh gives up; the others must still succeed.
	first, giveUp := context.WithCancel(ctx)
	firstErr := make(chan error, 1)
	go func() { _, err := stub.src.Key(waitingContext{first, waiting}, "k1"); firstErr <- err }()
	arrive()
	giveUp()
	if err := <-firstErr; !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled caller got %v", err)
	}

	errs := make(chan error, callers)
	for i := 0; i < callers; i++ {
		go func() { _, err := stub.src.Key(waitingContext{ctx, waiting}, "k1"); errs <- err }()
	}
	for i := 0; i < callers; i++ {
		arrive()
	}
	close(gate)
	for i := 0; i < callers; i++ {
		if err := <-errs; err != nil {
			t.Fatal(err)
		}
	}
	if n := stub.hits.Load(); n != 1 {
		t.Fatalf("%d fetches, want 1", n)
	}
}

func TestGoogleKeysStaleCutoffAndRetry(t *testing.T) {
	stub := newJWKSStub(t, nil)
	stub.mustKey(t, "k1")
	stub.fail()

	cutoff := time.Hour + wantStale
	stub.at(time.Hour) // expired and Google is down: the old key is the fallback
	stub.mustKey(t, "k1")
	stub.at(cutoff - time.Nanosecond)
	stub.mustKey(t, "k1")
	stub.at(cutoff + time.Minute)
	if stub.key(t, "k1") == nil {
		t.Fatal("a key past the cutoff must be refused")
	}

	hits := stub.hits.Load()
	stub.serve(jwk("k1"))
	stub.at(cutoff + time.Minute + wantRetry - time.Nanosecond)
	if err := stub.key(t, "k1"); !errors.Is(err, errGoogleKeysStale) || stub.hits.Load() != hits {
		t.Fatalf("inside the retry interval: err=%v, fetches %d -> %d", err, hits, stub.hits.Load())
	}
	stub.at(cutoff + time.Minute + wantRetry)
	stub.mustKey(t, "k1")
}

func TestGoogleKeysExactCutoff(t *testing.T) {
	stub := newJWKSStub(t, nil)
	stub.mustKey(t, "k1")
	stub.fail()
	stub.at(time.Hour + wantStale)
	if stub.key(t, "k1") == nil {
		t.Fatal("a key at the cutoff must be refused")
	}
}

// Google is reachable and has withdrawn the key: the first request after expiry must fail.
func TestGoogleKeysWithdrawnKeyRefusedAtExpiry(t *testing.T) {
	stub := newJWKSStub(t, nil)
	stub.mustKey(t, "k1")
	stub.serve(jwk("k2"))
	stub.at(time.Hour)
	if err := stub.key(t, "k1"); !errors.Is(err, errUnknownGoogleKey) {
		t.Fatalf("withdrawn key: %v", err)
	}
	stub.mustKey(t, "k2")
}

// Expiry ends the use of a key even right after a successful fetch, when unknown IDs are throttled.
func TestGoogleKeysShortLifetimeIsHonoured(t *testing.T) {
	for _, tc := range []struct {
		cacheControl string
		wait         time.Duration
	}{{"max-age=0", 0}, {"max-age=10", 10 * time.Second}} {
		t.Run(tc.cacheControl, func(t *testing.T) {
			stub := newJWKSStub(t, nil)
			stub.reply.Store(&jwksReply{http.StatusOK, tc.cacheControl, jwk("k1")})
			stub.mustKey(t, "k1")
			stub.serve(jwk("k2"))
			stub.at(tc.wait)
			if err := stub.key(t, "k1"); !errors.Is(err, errUnknownGoogleKey) {
				t.Fatalf("withdrawn key: %v", err)
			}
		})
	}
}

// The request starts inside the grace period and Google fails only after its end.
func TestGoogleKeysCutoffPassesDuringRefresh(t *testing.T) {
	stub := newJWKSStub(t, nil)
	stub.mustKey(t, "k1")
	stub.fail()
	stub.at(time.Hour + wantStale - time.Second)
	stub.onHit.Store(func() { stub.at(time.Hour + wantStale) })
	if stub.key(t, "k1") == nil {
		t.Fatal("the key passed the cutoff while waiting and must be refused")
	}
}

func TestGoogleKeysRotationAndUnknownKid(t *testing.T) {
	stub := newJWKSStub(t, nil)
	stub.mustKey(t, "k1")
	for i := 0; i < 5; i++ {
		if err := stub.key(t, "forged"); !errors.Is(err, errUnknownGoogleKey) {
			t.Fatal(err)
		}
	}
	if n := stub.hits.Load(); n != 1 {
		t.Fatalf("unknown key IDs caused %d fetches", n)
	}
	stub.serve(jwk("k2"))
	stub.at(time.Minute)
	stub.mustKey(t, "k2")
}

func TestGoogleKeysUnusableSetWithdrawsKeys(t *testing.T) {
	short := base64.RawURLEncoding.EncodeToString([]byte{0xc1, 0x02, 0x03})
	for name, keys := range map[string]string{
		"empty modulus":  `{"kid":"k1","kty":"RSA","n":"","e":"AQAB"}`,
		"short modulus":  `{"kid":"k1","kty":"RSA","n":"` + short + `","e":"AQAB"}`,
		"empty exponent": `{"kid":"k1","kty":"RSA","n":"` + testModulus + `","e":""}`,
		"huge exponent":  `{"kid":"k1","kty":"RSA","n":"` + testModulus + `","e":"` + testModulus + `"}`,
		"no key ID":      jwk(""),
		"no keys":        ``,
	} {
		t.Run(name, func(t *testing.T) {
			stub := newJWKSStub(t, nil)
			stub.mustKey(t, "k1")
			stub.serve(keys)
			stub.at(time.Hour)
			if err := stub.key(t, "k1"); !errors.Is(err, errNoGoogleKeys) {
				t.Fatalf("a key missing from a readable key set must be refused: %v", err)
			}
			stub.serve(jwk("k2"))
			stub.at(time.Hour + wantRetry) // the short retry interval applies
			stub.mustKey(t, "k2")
		})
	}
}

// Without a readable key set nothing is known to be withdrawn, so the cached key stays usable.
func TestGoogleKeysUnreadableResponseIsAnOutage(t *testing.T) {
	for _, body := range []string{`{}`, `{"keys":null}`, `<html>`, `{"keys":[`, `{"keys":[]}x`, `{"keys":[null]}`, `{"keys":[{}]}`,
		`{"keys":[]}` + strings.Repeat(" ", maxJWKSBytes)} {
		stub := newJWKSStub(t, nil)
		stub.mustKey(t, "k1")
		stub.body.Store(&body)
		stub.at(time.Hour)
		stub.mustKey(t, "k1")
	}
}

func TestParseMaxAge(t *testing.T) {
	for header, want := range map[string]time.Duration{
		"public, max-age=600":          10 * time.Minute,
		"Max-Age=600":                  10 * time.Minute,
		"max-age=0":                    0,
		"max-age=999999":               24 * time.Hour,
		"max-age=9223372036854775807":  24 * time.Hour,
		"max-age=99999999999999999999": 24 * time.Hour,
		"max-age=-1":                   time.Hour,
		"max-age=x":                    time.Hour,
		"":                             time.Hour,
	} {
		if got := parseMaxAge(header, time.Hour); got != want {
			t.Errorf("parseMaxAge(%q) = %v, want %v", header, got, want)
		}
	}
}
