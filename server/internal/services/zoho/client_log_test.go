package zoho

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
)

var logDir string

// The default logger is set up once per process, so its directory must outlive a single test.
func TestMain(m *testing.M) {
	dir, err := os.MkdirTemp("", "zoho-logs")
	if err != nil {
		panic(err)
	}
	logDir = dir
	logger.Initialize(logger.Config{Level: "DEBUG", EnableFile: true, LogDir: dir})
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

// Requests and responses hold customer records, and URLs hold search terms. Even with content
// logging on, they reach the console only, not the log files.
func TestDefaultLoggerDropsCustomerData(t *testing.T) {
	logger.SetContentLogging(true)
	defer logger.SetContentLogging(false)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"data":[{"Full_Name":"private reply"}]}`)
	}))
	defer server.Close()
	client, err := NewClient(&Config{BaseURL: server.URL, AuthToken: "private-token"})
	if err != nil {
		t.Fatal(err)
	}
	resp, err := client.doRequest(context.Background(), http.MethodPost, server.URL+"/search?phone=private-phone", map[string]string{"Full_Name": "private name"})
	if err != nil {
		t.Fatal(err)
	}
	if err := client.parseResponse(resp, nil); err != nil {
		t.Fatal(err)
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
	if strings.Contains(out, "private") {
		t.Fatalf("customer data was logged: %s", out)
	}
	for _, want := range []string{"[Zoho] Request payload", "[Zoho] Sending request", "[Zoho] Response received", `"status":200`} {
		if !strings.Contains(out, want) {
			t.Fatalf("log lost %q: %s", want, out)
		}
	}
}
