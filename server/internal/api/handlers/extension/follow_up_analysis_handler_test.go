package extension

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

var followUpLogLevel = "ERROR"

type followUpBilling struct {
	services.BillingService
	snapshot    services.SubscriptionSnapshot
	snapshotErr error
	consumeErr  error
	charged     chan string
}

func (b *followUpBilling) GetSubscriptionSnapshot(context.Context, uint) (*services.SubscriptionSnapshot, error) {
	return &b.snapshot, b.snapshotErr
}

func (b *followUpBilling) ConsumeAICredits(ctx context.Context, tenant, user uint, feature string, credits int) (int, int, error) {
	if ctx.Err() != nil {
		return 0, 0, ctx.Err()
	}
	b.charged <- fmt.Sprint(tenant, "/", user, "/", feature, "/", credits)
	return 48, 50, b.consumeErr
}

type followUpAnalysis func(ctx context.Context) ([]services.FollowUpChatResult, error)

func (f followUpAnalysis) Analyze(ctx context.Context, _ services.FollowUpRequest) ([]services.FollowUpChatResult, error) {
	return f(ctx)
}

func followUpEngine(service services.FollowUpAnalysisService, billing services.BillingService, tenant uint) *gin.Engine {
	gin.SetMode(gin.TestMode)
	logger.Initialize(logger.Config{Level: followUpLogLevel})
	engine := gin.New()
	engine.Use(middleware.LoggingMiddleware(logger.New(logger.Config{Level: followUpLogLevel})))
	engine.Use(func(c *gin.Context) {
		user := &models.User{TenantID: tenant}
		user.ID = 7
		c.Set(string(middleware.UserContextKey), user)
	})
	h := NewFollowUpAnalysisHandler(service, billing)
	engine.POST("/analyze", h.Limit, middleware.ExtendDeadline(FollowUpBudget), middleware.MaxBodySize(FollowUpMaxBody), h.Analyze)
	return engine
}

func followUpRequestBody() string {
	return fmt.Sprintf(`{"timeZone":"Asia/Singapore","chats":[{"ref":"c1","messages":[{"ref":"m1","fromMe":false,"at":%d,"text":"PRIVATE-TEXT"}]}]}`, time.Now().UnixMilli())
}

func TestFollowUpAnalysisCredits(t *testing.T) {
	found := []services.FollowUpChatResult{{Ref: "c1", Status: "ok", Suggestions: []services.FollowUpSuggestion{}}}
	plan := func(ai bool, remaining int) services.SubscriptionSnapshot {
		return services.SubscriptionSnapshot{Features: map[string]bool{"ai": ai}, AICreditsRemaining: remaining, AICreditsLimit: 50}
	}
	for _, tc := range []struct {
		name     string
		tenant   uint
		body     string
		billing  followUpBilling
		err      error
		status   int
		code     any
		message  string
		analysed bool
		charged  bool
	}{
		{name: "success", tenant: 3, billing: followUpBilling{snapshot: plan(true, 2)}, status: 200, code: 0.0, analysed: true, charged: true},
		{name: "invalid body", tenant: 3, body: `{"text":"PRIVATE-TEXT"}`, billing: followUpBilling{snapshot: plan(true, 2)}, status: 400, code: 400.0},
		{name: "invalid before guest", body: `{}`, status: 400, code: 400.0},
		{name: "body too large", tenant: 3, body: `{"timeZone":"` + strings.Repeat("x", FollowUpMaxBody) + `"}`, billing: followUpBilling{snapshot: plan(true, 2)}, status: 400, code: 400.0},
		{name: "guest", status: 402, code: "UPGRADE_REQUIRED"},
		{name: "one credit left", tenant: 3, billing: followUpBilling{snapshot: plan(true, 1)}, status: 429, code: "AI_QUOTA_EXCEEDED"},
		{name: "no AI in the plan", tenant: 3, billing: followUpBilling{snapshot: plan(false, 50)}, status: 429, code: "AI_QUOTA_EXCEEDED"},
		{name: "balance unreadable", tenant: 3, billing: followUpBilling{snapshotErr: errors.New("PRIVATE-TEXT")}, status: 500, code: 500.0},
		{name: "analysis failed", tenant: 3, billing: followUpBilling{snapshot: plan(true, 2)}, err: errors.New("PRIVATE-TEXT"), status: 502, code: "FOLLOW_UP_ANALYSIS_FAILED", message: "AI analysis failed", analysed: true},
		{name: "analysis timed out", tenant: 3, billing: followUpBilling{snapshot: plan(true, 2)}, err: context.DeadlineExceeded, status: 502, code: "FOLLOW_UP_ANALYSIS_FAILED", message: "AI request timed out", analysed: true},
		{name: "balance used up meanwhile", tenant: 3, billing: followUpBilling{snapshot: plan(true, 2), consumeErr: services.ErrAIQuotaExceeded}, status: 429, code: "AI_QUOTA_EXCEEDED", analysed: true, charged: true},
		{name: "deduction failed", tenant: 3, billing: followUpBilling{snapshot: plan(true, 2), consumeErr: errors.New("PRIVATE-TEXT")}, status: 500, code: 500.0, analysed: true, charged: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			billing := tc.billing
			billing.charged = make(chan string, 2)
			analysed := false
			engine := followUpEngine(followUpAnalysis(func(context.Context) ([]services.FollowUpChatResult, error) {
				analysed = true
				return found, tc.err
			}), &billing, tc.tenant)
			body := tc.body
			if body == "" {
				body = followUpRequestBody()
			}
			rec := httptest.NewRecorder()
			engine.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/analyze", strings.NewReader(body)))
			var got map[string]any
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if rec.Code != tc.status || got["code"] != tc.code || analysed != tc.analysed || (len(billing.charged) == 1) != tc.charged {
				t.Fatalf("status %d, body %s, analysed %v, charges %d", rec.Code, rec.Body, analysed, len(billing.charged))
			}
			if tc.message != "" && got["message"] != tc.message {
				t.Fatalf("message %v", got["message"])
			}
			if strings.Contains(rec.Body.String(), "PRIVATE") {
				t.Fatalf("the answer repeats private text: %s", rec.Body)
			}
			if (rec.Header().Get("X-AI-Credits-Remaining") != "") != (tc.status == 200) {
				t.Fatal("credit headers belong to a success only")
			}
			if tc.status == 200 {
				if charge := <-billing.charged; charge != "3/7/ai.follow_up/2" {
					t.Fatalf("charged %s", charge)
				}
				if want := `{"code":0,"data":{"chats":[{"ref":"c1","status":"ok","suggestions":[]}],"creditsCharged":2}}`; rec.Body.String() != want {
					t.Fatalf("body %s", rec.Body)
				}
			}
			if (tc.status == 429 || tc.status == 402) && got["feature"] != "ai.follow_up" {
				t.Fatalf("body %s", rec.Body)
			}
		})
	}
}

// The analysis outlives the server-wide timeouts, and a client that leaves is still charged once.
func TestFollowUpAnalysisAfterADisconnect(t *testing.T) {
	billing := &followUpBilling{charged: make(chan string, 2), snapshot: services.SubscriptionSnapshot{
		Features: map[string]bool{"ai": true}, AICreditsRemaining: 50, AICreditsLimit: 50}}
	started, left := make(chan struct{}), make(chan struct{})
	canceled := make(chan error, 1)
	engine := followUpEngine(followUpAnalysis(func(ctx context.Context) ([]services.FollowUpChatResult, error) {
		close(started)
		<-left
		time.Sleep(300 * time.Millisecond)
		canceled <- ctx.Err()
		return []services.FollowUpChatResult{}, ctx.Err()
	}), billing, 3)
	srv := httptest.NewUnstartedServer(engine)
	srv.Config.ReadTimeout, srv.Config.WriteTimeout = 100*time.Millisecond, 100*time.Millisecond
	srv.Start()
	defer srv.Close()

	conn, err := net.Dial("tcp", srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	body := followUpRequestBody()
	fmt.Fprintf(conn, "POST /analyze HTTP/1.1\r\nHost: test\r\nContent-Length: %d\r\n\r\n%s", len(body), body)
	<-started
	conn.Close()
	close(left)
	if err := <-canceled; err != nil {
		t.Fatalf("the analysis was stopped: %v", err)
	}
	select {
	case <-billing.charged:
	case <-time.After(5 * time.Second):
		t.Fatal("not charged")
	}
	if len(billing.charged) != 0 {
		t.Fatal("charged twice")
	}
}

func TestFollowUpAnalysisOutlivesTheServerWriteTimeout(t *testing.T) {
	billing := &followUpBilling{charged: make(chan string, 2), snapshot: services.SubscriptionSnapshot{
		Features: map[string]bool{"ai": true}, AICreditsRemaining: 50, AICreditsLimit: 50}}
	srv := httptest.NewUnstartedServer(followUpEngine(followUpAnalysis(func(ctx context.Context) ([]services.FollowUpChatResult, error) {
		time.Sleep(300 * time.Millisecond)
		return []services.FollowUpChatResult{}, ctx.Err()
	}), billing, 3))
	srv.Config.ReadTimeout, srv.Config.WriteTimeout = 100*time.Millisecond, 100*time.Millisecond
	srv.Start()
	defer srv.Close()
	conn, err := net.Dial("tcp", srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	body := followUpRequestBody()
	fmt.Fprintf(conn, "POST /analyze HTTP/1.1\r\nHost: test\r\nContent-Length: %d\r\n\r\n%s", len(body), body)
	res, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil || res.StatusCode != http.StatusOK {
		t.Fatalf("response %v, error %v", res, err)
	}
	res.Body.Close()
}

func TestFollowUpAnalysisLimit(t *testing.T) {
	engine := followUpEngine(nil, nil, 0)
	send := func(ip string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/analyze", bytes.NewReader([]byte("{}")))
		req.RemoteAddr = ip + ":1"
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		return rec
	}
	for i := range 20 {
		if rec := send("192.0.2.1"); rec.Code != http.StatusBadRequest {
			t.Fatalf("request %d: %d", i+1, rec.Code)
		}
	}
	rec := send("192.0.2.1")
	var body struct {
		Code  int `json:"code"`
		Retry int `json:"retryAfterSeconds"`
	}
	json.Unmarshal(rec.Body.Bytes(), &body)
	if rec.Code != 429 || body.Code != 429 || body.Retry < 55 || body.Retry > 60 || rec.Header().Get("Retry-After") != strconv.Itoa(body.Retry) {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if rec := send("192.0.2.2"); rec.Code != http.StatusBadRequest {
		t.Fatalf("another address: %d", rec.Code)
	}

	h := NewFollowUpAnalysisHandler(nil, nil)
	now := time.Now()
	for range 20 {
		h.wait("a", now)
	}
	if h.wait("a", now.Add(59500*time.Millisecond)) != 1 || h.wait("a", now.Add(time.Minute)) != 0 {
		t.Fatal("the window must end after one minute")
	}
}

// The whole route with debug logs, in a process of its own because the logger is set up once.
func TestFollowUpAnalysisLogsNoText(t *testing.T) {
	if os.Getenv("FOLLOW_UP_LOGS") == "" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestFollowUpAnalysisLogsNoText$")
		cmd.Env = append(os.Environ(), "FOLLOW_UP_LOGS=1")
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("%v\n%s", err, out)
		}
		if n := strings.Count(string(out), "Follow-up analysis finished"); n != 3 {
			t.Fatalf("%d analyses were logged\n%s", n, out)
		}
		if strings.Contains(string(out), "PRIVATE") {
			t.Fatalf("the logs hold private text\n%s", out)
		}
		return
	}
	followUpLogLevel = "DEBUG"
	answer := `{"chats":[{"ref":"c1","suggestions":[{"kind":"request","action":"PRIVATE-ACTION","day":null,"time":null,"sourceRef":"m1"}]}]}`
	for _, tc := range []struct {
		status  int
		content string
		want    int
	}{{200, answer, 200}, {200, "PRIVATE-ANSWER", 502}, {400, "", 502}} {
		ai := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(tc.status)
			json.NewEncoder(w).Encode(map[string]any{
				"error":   map[string]any{"message": "PRIVATE-ERROR"},
				"choices": []any{map[string]any{"message": map[string]any{"role": "assistant", "content": tc.content}, "finish_reason": "stop"}},
			})
		}))
		billing := &followUpBilling{charged: make(chan string, 1), snapshot: services.SubscriptionSnapshot{Features: map[string]bool{"ai": true}, AICreditsRemaining: 50}}
		engine := followUpEngine(services.NewFollowUpAnalysisService("fixture", ai.URL, "fixture"), billing, 3)
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/analyze", strings.NewReader(followUpRequestBody())))
		ai.Close()
		if rec.Code != tc.want {
			t.Errorf("status %d, expected %d", rec.Code, tc.want)
		}
	}
}
