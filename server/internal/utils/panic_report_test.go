package utils_test

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/utils"
)

// logProbe collects what the standard logger writes and signals each write.
type logProbe struct {
	mu      sync.Mutex
	lines   []string
	written chan struct{}
}

func newLogProbe() *logProbe {
	return &logProbe{written: make(chan struct{}, 1)}
}

func (p *logProbe) Write(b []byte) (int, error) {
	p.mu.Lock()
	p.lines = append(p.lines, string(b))
	p.mu.Unlock()
	select {
	case p.written <- struct{}{}:
	default:
	}
	return len(b), nil
}

func (p *logProbe) text() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return strings.Join(p.lines, "")
}

func TestPanicReportsOmitRecoveredValue(t *testing.T) {
	// hidden stands in for customer data or a key carried inside a panic value.
	const hidden = "synthetic-customer-content-5d2b7e"
	values := []struct {
		name  string
		value any
	}{
		{"string", "customer data " + hidden},
		{"error", errors.New("customer data " + hidden)},
	}
	helpers := []struct {
		name  string
		start func(f func()) <-chan error
	}{
		{"Go", func(f func()) <-chan error {
			utils.Go(f)
			return nil
		}},
		{"GoWithError", func(f func()) <-chan error {
			errs := make(chan error, 1)
			utils.GoWithError(errs, func() error {
				f()
				return nil
			})
			return errs
		}},
		{"GoNamed", func(f func()) <-chan error {
			utils.GoNamed("fixture", f)
			return nil
		}},
		{"GoNamedWithContext", func(f func()) <-chan error {
			utils.GoNamedWithContext(context.Background(), "fixture", func(context.Context) { f() })
			return nil
		}},
		{"GoGroup", func(f func()) <-chan error {
			group := utils.NewGoGroup("fixture")
			group.Go(f)
			group.Wait()
			return nil
		}},
		{"GoPool", func(f func()) <-chan error {
			pool := utils.NewGoPool("fixture", 1)
			pool.Submit(f)
			pool.Shutdown()
			return nil
		}},
		{"GoBatch", func(f func()) <-chan error {
			utils.GoBatch("fixture", 1, func(int) { f() })
			return nil
		}},
	}

	for _, value := range values {
		for _, helper := range helpers {
			t.Run(value.name+"/"+helper.name, func(t *testing.T) {
				probe := newLogProbe()
				log.SetOutput(probe)
				defer log.SetOutput(os.Stderr)

				errs := helper.start(func() { panic(value.value) })
				select {
				case <-probe.written:
				case <-time.After(5 * time.Second):
					t.Fatal("panic was not logged")
				}

				written := probe.text()
				kind := fmt.Sprintf("%T", value.value)
				if strings.Contains(written, hidden) {
					t.Errorf("panic value reached the log: %s", written)
				}
				if !strings.Contains(written, "type "+kind) {
					t.Errorf("log does not name the panic type %q: %s", kind, written)
				}
				if !strings.Contains(written, "TestPanicReportsOmitRecoveredValue") {
					t.Errorf("log does not keep the panicking frame: %s", written)
				}

				if errs == nil {
					return
				}
				select {
				case err := <-errs:
					if err == nil || strings.Contains(err.Error(), hidden) {
						t.Fatalf("panic error is %v", err)
					}
					if want := "panic: " + kind; err.Error() != want {
						t.Errorf("panic error is %q, want %q", err, want)
					}
				case <-time.After(5 * time.Second):
					t.Fatal("panic error was not reported")
				}
			})
		}
	}
}
