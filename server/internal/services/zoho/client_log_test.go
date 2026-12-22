package zoho

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

var (
	logDir string
	dbRows = make(chan string, 100)
)

// The default logger is set up once per process, so its directory must outlive a single test.
func TestMain(m *testing.M) {
	dir, err := os.MkdirTemp("", "zoho-logs")
	if err != nil {
		panic(err)
	}
	logDir = dir
	logger.Initialize(logger.Config{Level: "DEBUG", EnableFile: true, LogDir: dir, EnableDB: true}).SetDBCallback(func(e logger.LogEntry) {
		dbRows <- fmt.Sprintf("%+v", e)
	})
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

// Requests and responses hold customer records. They are printed only with content logging on,
// always without credentials, and never written to the log files.
func TestCustomerDataIsPrintedOnlyWhenEnabled(t *testing.T) {
	status := http.StatusOK
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
		fmt.Fprint(w, `{"data":[{"Full_Name":"private reply","session_token":"secret-1"}],"message":"rejected secret-4","status":"secret-6"}`)
	}))
	defer server.Close()
	client, err := NewClient(&Config{BaseURL: server.URL, AuthToken: "secret-2"})
	if err != nil {
		t.Fatal(err)
	}
	defer logger.SetContentLogging(false)
	for _, tc := range []struct {
		enabled       bool
		status        int
		sends, answer bool
	}{{false, 200, false, false}, {true, 200, true, true}, {true, 401, true, false}} {
		logger.SetContentLogging(tc.enabled)
		status = tc.status
		out := printed(t, func() {
			resp, err := client.doRequest(context.Background(), http.MethodPost, server.URL+"/search?phone=private-phone",
				map[string]string{"Full_Name": "private name", "Portal_Password": "secret-3", "Portal_Username": "secret-5"})
			if err != nil {
				t.Error(err)
				return
			}
			if err := client.parseResponse(resp, nil); (err != nil) != (tc.status != 200) {
				t.Error(err)
			}
		})
		if strings.Contains(out, "secret-") || strings.Contains(out, "private-phone") {
			t.Fatalf("%+v: credential or URL printed: %s", tc, out)
		}
		if strings.Contains(out, "private name") != tc.sends || strings.Contains(out, "private reply") != tc.answer {
			t.Fatalf("%+v: wrong content: %s", tc, out)
		}
	}

	files, _ := filepath.Glob(filepath.Join(logDir, "*.log"))
	out := ""
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		out += string(raw)
	}
	if strings.Contains(out, "private") || strings.Contains(out, "secret-") {
		t.Fatalf("customer data was logged: %s", out)
	}
	for i := 0; i < 9; i++ { // three requests with three entries each
		select {
		case row := <-dbRows:
			if strings.Contains(row, "private") || strings.Contains(row, "secret-") {
				t.Fatalf("customer data reached the log table: %s", row)
			}
		case <-time.After(5 * time.Second):
			t.Fatalf("only %d entries reached the log table", i)
		}
	}
	for _, want := range []string{"[Zoho] Request payload", "[Zoho] Sending request", "[Zoho] Response received", `"status":200`} {
		if !strings.Contains(out, want) {
			t.Fatalf("log lost %q: %s", want, out)
		}
	}
}

func printed(t *testing.T, run func()) string {
	t.Helper()
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout := os.Stdout
	os.Stdout = w
	done := make(chan string)
	go func() { out, _ := io.ReadAll(r); done <- string(out) }()
	func() { defer func() { os.Stdout = stdout; w.Close() }(); run() }()
	return <-done
}
