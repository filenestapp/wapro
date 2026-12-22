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

type recordingLogger struct{ out *strings.Builder }

func (l recordingLogger) Info(msg string, f ...interface{})  { fmt.Fprintln(l.out, msg, f) }
func (l recordingLogger) Error(msg string, f ...interface{}) { fmt.Fprintln(l.out, msg, f) }
func (l recordingLogger) Debug(msg string, f ...interface{}) { fmt.Fprintln(l.out, msg, f) }

// Requests and responses hold customer records, and may repeat credentials. They are never logged,
// whatever the content setting and the logger.
func TestCustomerDataIsNeverLogged(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"data":[{"Full_Name":"private reply","session_token":"secret-1"}]}`)
	}))
	defer server.Close()
	client, err := NewClient(&Config{BaseURL: server.URL, AuthToken: "secret-2"})
	if err != nil {
		t.Fatal(err)
	}
	logger.SetContentLogging(true)
	defer logger.SetContentLogging(false)
	var custom strings.Builder
	printedOut := printed(t, func() {
		for _, l := range []Logger{&DefaultLogger{}, recordingLogger{&custom}} {
			client.SetLogger(l)
			resp, err := client.doRequest(context.Background(), http.MethodPost, server.URL+"/search?phone=private-phone",
				map[string]string{"Full_Name": "private name", "Portal_Password": "secret-3"})
			if err != nil {
				t.Error(err)
				return
			}
			if err := client.parseResponse(resp, nil); err != nil {
				t.Error(err)
			}
		}
	})
	if out := printedOut + custom.String(); strings.Contains(out, "secret-") || strings.Contains(out, "private") {
		t.Fatalf("customer data was logged: %s", out)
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
	for i := 0; i < 3; i++ {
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
