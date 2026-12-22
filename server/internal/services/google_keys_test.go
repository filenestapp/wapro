package services

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// jwksStub is a local stand-in for Google's certs endpoint. It never leaves the machine.
type jwksStub struct {
	*httptest.Server
	hits atomic.Int32
	fail atomic.Bool
	kid  atomic.Value
	gate chan struct{} // when set, responses wait for it
}

func newJWKSStub(t *testing.T) (*jwksStub, *HTTPGoogleKeySource, *atomic.Int64) {
	t.Helper()
	stub := &jwksStub{}
	stub.kid.Store("k1")
	stub.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		stub.hits.Add(1)
		if stub.gate != nil {
			<-stub.gate
		}
		if stub.fail.Load() {
			http.Error(w, "down", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=3600")
		n := base64.RawURLEncoding.EncodeToString([]byte{0xc1, 0x02, 0x03})
		fmt.Fprintf(w, `{"keys":[{"kid":%q,"kty":"RSA","n":%q,"e":"AQAB"}]}`, stub.kid.Load(), n)
	}))
	t.Cleanup(stub.Close)
	offset := &atomic.Int64{}
	start := time.Now()
	src := NewHTTPGoogleKeySource()
	src.url = stub.URL
	src.now = func() time.Time { return start.Add(time.Duration(offset.Load())) }
	return stub, src, offset
}

func waitIdle(t *testing.T, s *HTTPGoogleKeySource) {
	t.Helper()
	s.mu.Lock()
	r := s.inflight
	s.mu.Unlock()
	if r != nil {
		<-r.done
	}
}

func TestGoogleKeysColdStartSharesOneFetch(t *testing.T) {
	stub, src, _ := newJWKSStub(t)
	stub.gate = make(chan struct{})

	// The caller that starts the refresh gives up; the others must still succeed.
	first, cancel := context.WithCancel(context.Background())
	firstErr := make(chan error, 1)
	go func() { _, err := src.Key(first, "k1"); firstErr <- err }()
	for stub.hits.Load() == 0 {
		time.Sleep(time.Millisecond)
	}
	cancel()
	if err := <-firstErr; !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled caller got %v", err)
	}

	var wg sync.WaitGroup
	errs := make(chan error, 20)
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); _, err := src.Key(context.Background(), "k1"); errs <- err }()
	}
	close(stub.gate)
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	if n := stub.hits.Load(); n != 1 {
		t.Fatalf("%d fetches, want 1", n)
	}
}

func TestGoogleKeysStaleCutoffAndRecovery(t *testing.T) {
	stub, src, offset := newJWKSStub(t)
	ctx := context.Background()
	if _, err := src.Key(ctx, "k1"); err != nil {
		t.Fatal(err)
	}
	stub.fail.Store(true)

	offset.Store(int64(time.Hour + time.Minute)) // expired, inside the grace period
	if _, err := src.Key(ctx, "k1"); err != nil {
		t.Fatalf("recently expired key: %v", err)
	}
	waitIdle(t, src)

	offset.Store(int64(time.Hour + maxJWKSStale)) // cutoff reached
	if _, err := src.Key(ctx, "k1"); err == nil {
		t.Fatal("a key past the cutoff must be refused")
	}
	hits := stub.hits.Load()
	if _, err := src.Key(ctx, "k1"); !errors.Is(err, errGoogleKeysStale) || stub.hits.Load() != hits {
		t.Fatalf("retry inside the backoff: err=%v, fetches %d -> %d", err, hits, stub.hits.Load())
	}

	stub.fail.Store(false)
	offset.Add(int64(jwksRetryInterval))
	if _, err := src.Key(ctx, "k1"); err != nil {
		t.Fatalf("recovery: %v", err)
	}
}

func TestGoogleKeysRotationAndUnknownKid(t *testing.T) {
	stub, src, offset := newJWKSStub(t)
	ctx := context.Background()
	if _, err := src.Key(ctx, "k1"); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 5; i++ {
		if _, err := src.Key(ctx, "forged"); !errors.Is(err, errUnknownGoogleKey) {
			t.Fatal(err)
		}
	}
	if n := stub.hits.Load(); n != 1 {
		t.Fatalf("unknown key IDs caused %d fetches", n)
	}
	stub.kid.Store("k2")
	offset.Store(int64(minJWKSRefreshInterval))
	if _, err := src.Key(ctx, "k2"); err != nil {
		t.Fatalf("rotated key: %v", err)
	}
	if _, err := src.Key(ctx, "k1"); !errors.Is(err, errUnknownGoogleKey) {
		t.Fatalf("withdrawn key: %v", err)
	}
}
