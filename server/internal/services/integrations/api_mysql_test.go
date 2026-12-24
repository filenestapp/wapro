package integrations_test

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/wa-plus/wa-plus-extension/server/internal/api"
	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	applog "github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/integrations"
)

const testKeys = "a:MTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTE="

type fixture struct {
	t         *testing.T
	db        *gorm.DB
	repo      repositories.IntegrationRepository
	service   *integrations.Service
	auth      *services.AuthService
	router    func(*integrations.Service) http.Handler
	handler   http.Handler
	transport *http.Transport                          // to the external system
	answer    func(http.ResponseWriter, *http.Request) // of the external system
}

func openDatabase(t *testing.T) *gorm.DB {
	t.Helper()
	socket := os.Getenv("WAPRO_TEST_MYSQL_SOCKET")
	if socket == "" {
		t.Skip("requires disposable WAPRO_TEST_MYSQL_SOCKET")
	}
	open := func(schema string) *gorm.DB {
		db, err := gorm.Open(mysql.Open("root@unix("+socket+")/"+schema+"?parseTime=true"), &gorm.Config{Logger: logger.Discard, IgnoreRelationshipsWhenMigrating: true})
		if err != nil {
			t.Fatal(err)
		}
		conn, err := db.DB()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { conn.Close() })
		return db
	}
	root, name := open(""), "integrations_"+uuid.NewString()
	if err := root.Exec("CREATE DATABASE `" + name + "`").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := root.Exec("DROP DATABASE `" + name + "`").Error; err != nil {
			t.Error(err)
		}
	})
	db := open(name)
	if err := db.AutoMigrate(&models.SeatInvitation{}, &models.Tenant{}, &models.User{}, &models.WhatsAppRole{}, &models.WhatsAppRolePermission{}, &models.Plan{},
		&models.Subscription{}, &models.UsagePeriod{}, &models.UsageLedger{}, &models.BillingEvent{}); err != nil {
		t.Fatal(err)
	}
	// The real migrations, twice: they can be repeated. They keep variables, so they need one connection.
	err := db.Connection(func(tx *gorm.DB) error {
		for _, name := range []string{"20261223_003_integrations", "20261224_005_integration_oauth2"} {
			migration, err := os.ReadFile("../../../migrations/" + name + "_mysql.sql")
			if err != nil {
				return err
			}
			for range 2 {
				for _, statement := range strings.Split(string(migration), ";\n") {
					if strings.TrimSpace(statement) == "" {
						continue
					}
					if err := tx.Exec(statement).Error; err != nil {
						return err
					}
				}
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	db := openDatabase(t)
	f := &fixture{t: t, db: db, repo: repositories.NewIntegrationRepository(db)}

	cfg := &config.Config{}
	cfg.App.LocaleHeader, cfg.App.DefaultLocale, cfg.Billing.DefaultTrialDays = "Accept-Language", "en", 14
	tenants, users := repositories.NewTenantRepository(db), repositories.NewUserRepository(db)
	billing := services.NewBillingService(repositories.NewBillingRepository(db), tenants, users, nil, cfg)
	if err := billing.SeedDefaultPlans(context.Background()); err != nil {
		t.Fatal(err)
	}
	f.auth = services.NewAuthService(users, tenants, repositories.NewWhatsAppRoleRepository(db), uuid.NewString(), time.Hour, time.Hour, time.Minute)
	f.auth.SetIdentityRepository(repositories.NewAuthIdentityRepository(db))
	f.auth.SetBillingService(billing)
	gin.SetMode(gin.TestMode)
	f.router = func(service *integrations.Service) http.Handler {
		return api.NewRouter(api.Dependencies{Database: db, AuthService: f.auth, BillingService: billing, Config: cfg, Integrations: service,
			Translator: i18n.NewManager("en"), Logger: applog.Initialize(applog.Config{Level: "FATAL"})})
	}

	external := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { f.answer(w, r) }))
	t.Cleanup(external.Close)
	f.service = f.newService(testKeys)
	f.transport = &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: true}, // only this local server is ever reached
		DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, external.Listener.Addr().String())
		},
	}
	f.service.UseTransport(f.transport)
	f.handler = f.router(f.service)
	return f
}

func (f *fixture) newService(keys string) *integrations.Service {
	f.t.Helper()
	ring, err := integrations.ParseKeyring(keys)
	if err != nil {
		f.t.Fatal(err)
	}
	return integrations.NewService(f.repo, ring)
}

func (f *fixture) create(row any) {
	f.t.Helper()
	if err := f.db.Create(row).Error; err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) workspace(code, plan string) models.Tenant {
	f.t.Helper()
	tenant := models.Tenant{Code: code, ExternalID: code, IsActive: true}
	f.create(&tenant)
	end := time.Now().Add(24 * time.Hour)
	f.create(&models.Subscription{TenantID: tenant.ID, PlanCode: plan, Status: "active", SeatLimit: 3, CurrentPeriodEnd: &end})
	return tenant
}

func (f *fixture) user(tenant models.Tenant, name, role string) *client {
	f.t.Helper()
	user := models.User{TenantID: tenant.ID, ExternalID: name + "@c.us", Role: role, Status: "active"}
	f.create(&user)
	token, _, err := f.auth.GenerateTokenWithExpiry(user.ID, tenant.ID)
	if err != nil {
		f.t.Fatal(err)
	}
	return &client{f: f, id: user.ID, token: token}
}

type client struct {
	f     *fixture
	id    uint
	token string
}

type reply struct {
	status int
	header http.Header
	text   string
	Code   any             `json:"code"`
	Data   json.RawMessage `json:"data"`
}

func (c *client) call(method, path, body string) reply {
	req := httptest.NewRequest(method, "/api/integrations"+path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+c.token)
	rec := httptest.NewRecorder()
	c.f.handler.ServeHTTP(rec, req)
	got := reply{status: rec.Code, header: rec.Header(), text: rec.Body.String()}
	json.Unmarshal(rec.Body.Bytes(), &got)
	return got
}

// want makes a call, checks status and code, and returns the data.
func (c *client) want(status int, code any, method, path, body string) map[string]any {
	c.f.t.Helper()
	got := c.call(method, path, body)
	if got.status != status || fmt.Sprint(got.Code) != fmt.Sprint(code) {
		c.f.t.Fatalf("%s %s: got %d %s, want %d %v", method, path, got.status, got.text, status, code)
	}
	var data map[string]any
	json.Unmarshal(got.Data, &data)
	return data
}

func (c *client) list(path string) []map[string]any {
	c.f.t.Helper()
	got := c.call("GET", path, "")
	var items []map[string]any
	if err := json.Unmarshal(got.Data, &items); got.status != 200 || err != nil || items == nil {
		c.f.t.Fatalf("GET %s: %d %s", path, got.status, got.text)
	}
	return items
}

func connectionBody(scope, extra string) string {
	return `{"name":"Orders","scope":"` + scope + `","baseUrl":"https://api.example.com/v1","auth":{"type":"api_key","in":"header","name":"X-Key"}` + extra + `}`
}

func actionBody(connection any, extra string) string {
	return fmt.Sprintf(`{"connectionId":"%v","name":"Find","kind":"read","request":{"method":"GET","path":"/orders","query":{"phone":"{{contact.phone}}"}},
		"output":{"no":"$.items[0].no"}%s}`, connection, extra)
}

const withSecret = `,"secret":{"value":"top-secret"}`

func TestIntegrationsMySQL(t *testing.T) {
	f := newFixture(t)
	company := f.workspace("company", "business")
	owner, member := f.user(company, "owner", "owner"), f.user(company, "member", "user")
	stranger := f.user(f.workspace("other", "business"), "stranger", "owner")
	f.answer = func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Key") != "top-secret" {
			w.WriteHeader(401)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"items":[{"no":"A-%s"}]}`, r.URL.Query().Get("phone"))
	}

	team := owner.want(200, 0, "POST", "/connections", connectionBody("team", withSecret))
	personal := member.want(200, 0, "POST", "/connections", connectionBody("personal", withSecret))
	if team["hasSecret"] != true || team["version"] != 1.0 || team["scope"] != "team" {
		t.Fatalf("created %v", team)
	}
	action := owner.want(200, 0, "POST", "/actions", actionBody(team["id"], ""))
	if fmt.Sprint(action["inputs"]) != "[contact.phone]" || action["timeoutSeconds"] != 30.0 {
		t.Fatalf("created %v", action)
	}
	own := member.want(200, 0, "POST", "/actions", actionBody(personal["id"], ""))
	run := fmt.Sprintf("/actions/%v/run", action["id"])
	const input = `{"input":{"contact":{"phone":"65","name":"not needed"}}}`

	t.Run("nothing returns or stores the plain secret", func(t *testing.T) {
		for _, c := range []*client{owner, member} {
			for _, path := range []string{"/connections", "/actions", "/runs"} {
				if text := c.call("GET", path, "").text; strings.Contains(text, "secret\":\"") || strings.Contains(text, "top-secret") {
					t.Error(text)
				}
			}
		}
		var stored []string
		if err := f.db.Table("integration_connections").Pluck("secret", &stored).Error; err != nil || len(stored) != 2 {
			t.Fatalf("%v, %v", stored, err)
		}
		if strings.Contains(strings.Join(stored, ""), "top-secret") || stored[0] == stored[1] {
			t.Errorf("stored %v", stored)
		}
	})

	t.Run("members run team actions without seeing their settings", func(t *testing.T) {
		result := member.want(200, 0, "POST", run, input)
		if fmt.Sprint(result["output"]) != "map[no:A-65]" || result["runId"] == "" {
			t.Errorf("got %v", result)
		}
		for _, path := range []string{"/connections", "/actions"} {
			items := member.list(path)
			if len(items) != 2 {
				t.Fatalf("%s: %v", path, items)
			}
			for _, item := range items {
				_, address := item["baseUrl"]
				_, request := item["request"]
				if visible := address || request; visible != (item["scope"] == "personal") || item["editable"] != (item["scope"] == "personal") {
					t.Errorf("%s: %v", path, item)
				}
			}
		}
		id := fmt.Sprint(team["id"])
		member.want(403, 403, "POST", "/connections", connectionBody("team", withSecret))
		member.want(403, 403, "PUT", "/connections/"+id, connectionBody("team", `,"version":1`))
		member.want(403, 403, "DELETE", "/connections/"+id, "")
		member.want(403, 403, "POST", "/actions", actionBody(id, ""))
		member.want(403, 403, "PUT", fmt.Sprintf("/actions/%v", action["id"]), actionBody(id, `,"version":1`))
		member.want(403, 403, "DELETE", fmt.Sprintf("/actions/%v", action["id"]), "")
		member.want(403, 403, "POST", "/actions/test", `{"action":`+actionBody(id, "")+`}`)
	})

	t.Run("others get 404", func(t *testing.T) {
		if items := stranger.list("/connections"); len(items) != 0 {
			t.Errorf("listed %v", items)
		}
		check := func(c *client, connection, action any) {
			c.want(404, "INTEGRATION_NOT_FOUND", "PUT", fmt.Sprintf("/connections/%v", connection), connectionBody("", `,"version":1`))
			c.want(404, "INTEGRATION_NOT_FOUND", "DELETE", fmt.Sprintf("/connections/%v", connection), "")
			c.want(404, "INTEGRATION_NOT_FOUND", "POST", "/actions", actionBody(connection, ""))
			c.want(404, "INTEGRATION_NOT_FOUND", "PUT", fmt.Sprintf("/actions/%v", action), actionBody(connection, `,"version":1`))
			c.want(404, "INTEGRATION_NOT_FOUND", "DELETE", fmt.Sprintf("/actions/%v", action), "")
			c.want(404, "INTEGRATION_NOT_FOUND", "POST", fmt.Sprintf("/actions/%v/run", action), input)
			c.want(404, "INTEGRATION_NOT_FOUND", "POST", "/actions/test", `{"action":`+actionBody(connection, "")+`}`)
		}
		check(stranger, team["id"], action["id"])
		check(stranger, personal["id"], own["id"])
		check(owner, personal["id"], own["id"])
	})

	t.Run("a role can take the right to change away", func(t *testing.T) {
		role := models.WhatsAppRole{TenantID: company.ID, Name: "reader", IsActive: true}
		f.create(&role)
		f.create(&models.WhatsAppRolePermission{RoleID: role.ID, PagesJSON: `{}`, OperationsJSON: `{"credentials:update":false}`})
		reader := f.user(company, "reader", "user")
		if err := f.db.Model(&models.User{}).Where("id = ?", reader.id).Update("whats_app_role_id", role.ID).Error; err != nil {
			t.Fatal(err)
		}
		reader.want(403, 403, "POST", "/connections", connectionBody("personal", withSecret))
		reader.want(200, 0, "POST", run, input)
	})

	t.Run("the address and sign-in only change together with the secret", func(t *testing.T) {
		path := fmt.Sprintf("/connections/%v", personal["id"])
		change := func(old, new, extra string) string {
			return strings.Replace(connectionBody("personal", extra), old, new, 1)
		}
		member.want(400, 400, "PUT", path, change("api.example.com", "evil.example.com", `,"version":1`))
		member.want(400, 400, "PUT", path, change("X-Key", "X-Other", `,"version":1`))
		member.want(400, 400, "PUT", path, change(`"personal"`, `"team"`, `,"version":1`))
		member.want(400, 400, "PUT", path, connectionBody("personal", ""))
		renamed := member.want(200, 0, "PUT", path, change("/v1", "/v2", `,"version":1`))
		if renamed["version"] != 2.0 || renamed["hasSecret"] != true {
			t.Errorf("got %v", renamed)
		}
		member.want(409, "INTEGRATION_CHANGED", "PUT", path, connectionBody("personal", `,"version":1`))
		member.want(200, 0, "POST", fmt.Sprintf("/actions/%v/run", own["id"]), input)
		none := member.want(200, 0, "PUT", path, change(`{"type":"api_key","in":"header","name":"X-Key"}`, `{"type":"none"}`, `,"version":2`))
		if none["hasSecret"] != false {
			t.Errorf("got %v", none)
		}
	})

	t.Run("a connection gets its own access tokens", func(t *testing.T) {
		answer := f.answer
		defer func() { f.answer = answer }()
		refuse := false
		f.answer = func(w http.ResponseWriter, r *http.Request) {
			switch {
			case r.Host == "accounts.example.com" && refuse:
				io.WriteString(w, `{"error":"private text"}`)
			case r.Host == "accounts.example.com" && r.FormValue("client_secret") == "top-secret" && r.FormValue("org") == "7":
				io.WriteString(w, `{"access_token":"private-token","expires_in":3600}`)
			case r.Header.Get("Authorization") == "Bearer private-token":
				io.WriteString(w, `{"items":[{"no":"B-1"}]}`)
			default:
				w.WriteHeader(401)
			}
		}
		body := func(tokenURL, extra string) string {
			return `{"name":"CRM","scope":"team","baseUrl":"https://api.example.com/v1","auth":{"type":"oauth2","tokenUrl":"` + tokenURL +
				`","clientId":"client","scope":"a.READ","params":{"org":"7"}}` + extra + `}`
		}
		const address = "https://accounts.example.com/token"
		owner.want(400, 400, "POST", "/connections", body(address, ""))
		owner.want(400, 400, "POST", "/connections", body("https://10.0.0.1/token", withSecret))
		crm := owner.want(200, 0, "POST", "/connections", body(address, withSecret))
		if got := fmt.Sprint(crm["auth"]); got != "map[clientId:client params:map[org:7] scheme:Bearer scope:a.READ tokenUrl:"+address+" type:oauth2]" {
			t.Errorf("got %s", got)
		}
		path := fmt.Sprintf("/connections/%v", crm["id"])
		find := owner.want(200, 0, "POST", "/actions", actionBody(crm["id"], ""))
		runCRM := fmt.Sprintf("/actions/%v/run", find["id"])
		if result := member.want(200, 0, "POST", runCRM, input); fmt.Sprint(result["output"]) != "map[no:B-1]" {
			t.Errorf("got %v", result)
		}
		if text := member.call("GET", "/connections", "").text; strings.Contains(text, "accounts.example.com") {
			t.Error(text)
		}
		// The secret stays with the address it was entered for.
		owner.want(400, 400, "PUT", path, body("https://evil.example.com/token", `,"version":1`))
		if kept := owner.want(200, 0, "PUT", path, body(address, `,"version":1`)); kept["hasSecret"] != true {
			t.Errorf("got %v", kept)
		}
		refuse = true
		got := owner.call("POST", runCRM, input)
		if got.status != 502 || !strings.Contains(got.text, `"type":"auth_failed","upstreamStatus":null`) || strings.Contains(got.text, "private") {
			t.Errorf("got %d %s", got.status, got.text)
		}
		var rows int64
		if err := f.db.Table("integration_connections").Where("CONCAT_WS(' ', secret, auth_settings, auth_username) REGEXP 'private-token|top-secret'").Count(&rows).Error; err != nil || rows != 0 {
			t.Errorf("%d rows hold a plain secret or token, %v", rows, err)
		}
		back := strings.Replace(connectionBody("team", withSecret+`,"version":2`), "Orders", "CRM", 1)
		if plain := owner.want(200, 0, "PUT", path, back); fmt.Sprint(plain["auth"]) != "map[in:header name:X-Key type:api_key]" {
			t.Errorf("got %v", plain)
		}
		owner.want(200, 0, "DELETE", path, "")
	})

	t.Run("a failed run names its kind and nothing else", func(t *testing.T) {
		answer := f.answer
		defer func() { f.answer = answer }()
		f.answer = func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(422)
			io.WriteString(w, `{"message":"private text"}`)
		}
		got := owner.call("POST", run, input)
		if got.status != 502 || got.Code != "INTEGRATION_RUN_FAILED" || strings.Contains(got.text, "private") ||
			!strings.Contains(got.text, `"type":"rejected","upstreamStatus":422`) {
			t.Errorf("got %d %s", got.status, got.text)
		}
		f.answer = func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "<html>") }
		if got := owner.call("POST", run, input); !strings.Contains(got.text, `"type":"invalid_answer","upstreamStatus":200`) {
			t.Errorf("got %d %s", got.status, got.text)
		}
		owner.want(400, 400, "POST", run, `{"input":{"contact":{"phone":5}}}`)
		owner.want(400, 400, "POST", run, input+` {}`)
		owner.want(400, 400, "POST", run, "")
		owner.want(400, 400, "POST", run, `{"input":{"contact":{"phone":"`+strings.Repeat("1", 256<<10)+`"}}}`)
	})

	t.Run("an action needs its connection and can move to another one", func(t *testing.T) {
		for _, body := range []string{actionBody("", ""), actionBody("", `,"version":1`)} {
			owner.want(400, 400, "POST", "/actions", body)
			owner.want(400, 400, "PUT", fmt.Sprintf("/actions/%v", action["id"]), body)
			owner.want(400, 400, "POST", "/actions/test", `{"action":`+body+`}`)
		}
		private := owner.want(200, 0, "POST", "/connections", connectionBody("personal", withSecret))
		second := owner.want(200, 0, "POST", "/connections", strings.Replace(connectionBody("team", withSecret), "/v1", "/v2", 1))
		moving := owner.want(200, 0, "POST", "/actions", actionBody(team["id"], ""))
		path := fmt.Sprintf("/actions/%v", moving["id"])
		owner.want(400, 400, "PUT", path, actionBody(private["id"], `,"version":1`))
		owner.want(404, "INTEGRATION_NOT_FOUND", "PUT", path, actionBody(personal["id"], `,"version":1`))
		if moved := owner.want(200, 0, "PUT", path, actionBody(second["id"], `,"version":1`)); moved["connectionId"] != second["id"] || moved["version"] != 2.0 {
			t.Errorf("got %v", moved)
		}
		answer := f.answer
		defer func() { f.answer = answer }()
		f.answer = func(w http.ResponseWriter, r *http.Request) { fmt.Fprintf(w, `{"items":[{"no":%q}]}`, r.URL.Path) }
		if result := member.want(200, 0, "POST", path+"/run", input); fmt.Sprint(result["output"]) != "map[no:/v2/orders]" {
			t.Errorf("got %v", result)
		}
		owner.want(200, 0, "DELETE", fmt.Sprintf("/connections/%v", second["id"]), "")
		owner.want(200, 0, "DELETE", fmt.Sprintf("/connections/%v", private["id"]), "")
	})

	t.Run("a damaged action does not hide the others", func(t *testing.T) {
		damaged := owner.want(200, 0, "POST", "/actions", actionBody(team["id"], ""))
		before := len(member.list("/actions"))
		if err := f.db.Exec("UPDATE integration_actions SET request = '{' WHERE id = ?", damaged["id"]).Error; err != nil {
			t.Fatal(err)
		}
		if after := len(member.list("/actions")); after != before-1 {
			t.Errorf("%d actions listed, then %d", before, after)
		}
		owner.want(200, 0, "DELETE", fmt.Sprintf("/actions/%v", damaged["id"]), "")
	})

	t.Run("a client that disconnects does not stop a run", func(t *testing.T) {
		answer := f.answer
		defer func() { f.answer = answer }()
		ctx, disconnect := context.WithCancel(context.Background())
		f.answer = func(w http.ResponseWriter, _ *http.Request) {
			disconnect()
			time.Sleep(200 * time.Millisecond)
			io.WriteString(w, `{}`)
		}
		before := len(owner.list("/runs"))
		req := httptest.NewRequest("POST", "/api/integrations"+run, strings.NewReader(input)).WithContext(ctx)
		req.Header.Set("Authorization", "Bearer "+owner.token)
		f.handler.ServeHTTP(httptest.NewRecorder(), req)
		if runs := owner.list("/runs"); len(runs) != before+1 || runs[0]["result"] != "ok" {
			t.Errorf("%d runs before, now %v", before, runs)
		}
	})

	t.Run("a run that is still going when the server stops is recorded", func(t *testing.T) {
		answer, current := f.answer, f.handler
		defer func() { f.answer, f.handler = answer, current }()
		service := f.newService(testKeys)
		service.UseTransport(f.transport)
		f.handler = f.router(service)
		release, arrived := make(chan struct{}), make(chan struct{}, 10)
		f.answer = func(w http.ResponseWriter, _ *http.Request) {
			arrived <- struct{}{}
			<-release
			io.WriteString(w, `{}`)
		}
		ended := make(chan reply, 1)
		go func() { ended <- owner.call("POST", run, input) }()
		<-arrived
		first := owner.list("/runs")[0]
		if first["result"] != "unknown" || first["durationMs"] != 0.0 || first["upstreamStatus"] != nil {
			t.Errorf("got %v during the run", first)
		}

		// The time is over before the run ends: its record stays as it is.
		short, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		defer cancel()
		if service.Drain(short) {
			t.Error("the running one was not waited for")
		}
		before := len(owner.list("/runs"))
		owner.want(503, "INTEGRATION_STOPPING", "POST", run, input)
		owner.want(503, "INTEGRATION_STOPPING", "POST", "/actions/test", `{"action":`+actionBody(team["id"], "")+`,"input":{"contact":{"phone":"7"}}}`)
		if now := owner.list("/runs"); len(now) != before || len(arrived) != 0 || now[0]["runId"] != first["runId"] || now[0]["result"] != "unknown" {
			t.Errorf("%d runs before, now %v", before, now)
		}

		close(release)
		if !service.Drain(context.Background()) {
			t.Error("the run did not end")
		}
		last := owner.list("/runs")[0]
		if got := <-ended; got.status != 200 || last["runId"] != first["runId"] || last["result"] != "ok" || last["upstreamStatus"] != 200.0 || last["startedAt"] != first["startedAt"] {
			t.Errorf("answered %d, recorded %v", got.status, last)
		}
	})

	t.Run("a run is recorded at its end if that failed at its start", func(t *testing.T) {
		row := models.IntegrationRun{ID: "run_" + uuid.NewString(), TenantID: company.ID, UserID: owner.id, StartedAt: time.Now(), Result: "ok"}
		if err := f.repo.SaveRun(context.Background(), &row); err != nil {
			t.Fatal(err)
		}
		if last := owner.list("/runs")[0]; last["runId"] != row.ID {
			t.Errorf("got %v", last)
		}
	})

	t.Run("a user has few runs at the same time", func(t *testing.T) {
		answer := f.answer
		defer func() { f.answer = answer }()
		release, arrived := make(chan struct{}), make(chan struct{}, 10)
		f.answer = func(w http.ResponseWriter, _ *http.Request) {
			arrived <- struct{}{}
			<-release
			io.WriteString(w, `{}`)
		}
		var group sync.WaitGroup
		for range 5 {
			group.Add(1)
			go func() {
				defer group.Done()
				if got := member.call("POST", run, input); got.status != 200 {
					t.Errorf("got %d %s", got.status, got.text)
				}
			}()
		}
		for range 5 {
			<-arrived
		}
		got := member.call("POST", run, input)
		close(release)
		group.Wait()
		if got.status != 429 || got.header.Get("Retry-After") != "5" || !strings.Contains(got.text, `"data":null`) {
			t.Errorf("got %d %s", got.status, got.text)
		}
		member.want(200, 0, "POST", run, input)
	})

	t.Run("errors keep their code over the WebSocket bridge", func(t *testing.T) {
		server := httptest.NewServer(f.handler)
		defer server.Close()
		conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/api/ws",
			http.Header{"Authorization": {"Bearer " + owner.token}})
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		ask := func(id, action, body string) (success bool, data, failure map[string]any) {
			t.Helper()
			message := fmt.Sprintf(`{"id":%q,"type":"request","action":%q,"params":{"body":%s}}`, id, action, body)
			if err := conn.WriteMessage(websocket.TextMessage, []byte(message)); err != nil {
				t.Fatal(err)
			}
			conn.SetReadDeadline(time.Now().Add(10 * time.Second))
			for {
				var got struct {
					ID      string         `json:"id"`
					Success bool           `json:"success"`
					Data    map[string]any `json:"data"`
					Error   string         `json:"error"`
				}
				if err := conn.ReadJSON(&got); err != nil {
					t.Fatal(err)
				}
				if got.ID == id {
					json.Unmarshal([]byte(got.Error), &failure)
					return got.Success, got.Data, failure
				}
			}
		}
		if ok, data, _ := ask("1", "POST:/api/integrations"+run, input); !ok || data["code"] != 0.0 {
			t.Errorf("got %v, %v", ok, data)
		}
		if ok, _, failure := ask("2", "POST:/api/integrations/actions/act_none/run", input); ok || failure["code"] != "INTEGRATION_NOT_FOUND" {
			t.Errorf("got %v, %v", ok, failure)
		}
		answer := f.answer
		defer func() { f.answer = answer }()
		f.answer = func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(403) }
		if ok, _, failure := ask("3", "POST:/api/integrations"+run, input); ok || failure["code"] != "INTEGRATION_RUN_FAILED" ||
			!strings.Contains(fmt.Sprint(failure["data"]), "type:auth_failed") {
			t.Errorf("got %v, %v", ok, failure)
		}
	})

	t.Run("an unsaved action can be tested", func(t *testing.T) {
		result := owner.want(200, 0, "POST", "/actions/test", `{"action":`+actionBody(team["id"], "")+`,"input":{"contact":{"phone":"7"}}}`)
		if fmt.Sprint(result["output"]) != "map[no:A-7]" {
			t.Errorf("got %v", result)
		}
	})

	t.Run("runs are listed by who may see them", func(t *testing.T) {
		mine, all := member.list("/runs"), owner.list("/runs")
		for _, item := range mine {
			if item["userId"] != float64(member.id) {
				t.Errorf("listed %v", item)
			}
		}
		results := map[any]int{}
		byMember := false
		for _, item := range all {
			results[item["result"]]++
			byMember = byMember || item["userId"] == float64(member.id)
			if item["actionId"] == own["id"] {
				t.Errorf("the owner sees a personal run: %v", item)
			}
			if len(item) != 8 {
				t.Errorf("fields of a run: %v", item)
			}
		}
		if !byMember || results["ok"] == 0 || results["rejected"] != 1 || results["invalid_answer"] != 1 {
			t.Errorf("listed %v", all)
		}
		first := owner.list("/runs?limit=2")
		rest := owner.list(fmt.Sprintf("/runs?limit=100&before=%v", first[1]["runId"]))
		if len(first) != 2 || len(first)+len(rest) != len(all) || rest[0]["runId"] != all[2]["runId"] {
			t.Errorf("pages of %d and %d from %d", len(first), len(rest), len(all))
		}
		if items := owner.list(fmt.Sprintf("/runs?actionId=%v", action["id"])); len(items) == 0 || len(items) >= len(all) {
			t.Errorf("%d runs of the action from %d", len(items), len(all))
		}
		stranger.want(404, "INTEGRATION_NOT_FOUND", "GET", fmt.Sprintf("/runs?before=%v", all[0]["runId"]), "")
		if items := stranger.list("/runs"); len(items) != 0 {
			t.Errorf("listed %v", items)
		}
	})

	t.Run("old runs are deleted", func(t *testing.T) {
		before := len(owner.list("/runs"))
		if err := f.db.Exec("UPDATE integration_runs SET started_at = started_at - INTERVAL 31 DAY ORDER BY id LIMIT 1").Error; err != nil {
			t.Fatal(err)
		}
		if err := f.repo.DeleteRunsBefore(context.Background(), time.Now().Add(-30*24*time.Hour)); err != nil {
			t.Fatal(err)
		}
		var left int64
		f.db.Table("integration_runs").Where("tenant_id = ?", company.ID).Count(&left)
		if left == 0 || int(left) < before-1 {
			t.Errorf("%d left from %d", left, before)
		}
		var old int64
		f.db.Table("integration_runs").Where("started_at < ?", time.Now().Add(-30*24*time.Hour)).Count(&old)
		if old != 0 {
			t.Errorf("%d old runs left", old)
		}
	})

	t.Run("a stored secret whose key is gone must be entered again", func(t *testing.T) {
		current := f.handler
		defer func() { f.handler = current }()
		f.handler = f.router(f.newService("b:MjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjI="))
		if got := owner.call("POST", run, input); !strings.Contains(got.text, `"type":"sign_in_missing","upstreamStatus":null`) {
			t.Errorf("got %s", got.text)
		}
		if items := owner.list("/connections"); items[0]["hasSecret"] != false {
			t.Errorf("listed %v", items)
		}
	})

	t.Run("without keys everything answers 503", func(t *testing.T) {
		current := f.handler
		defer func() { f.handler = current }()
		f.handler = f.router(f.newService(""))
		owner.want(503, "INTEGRATION_UNAVAILABLE", "GET", "/connections", "")
		owner.want(503, "INTEGRATION_UNAVAILABLE", "POST", run, input)
	})

	t.Run("the plan is needed, and a downgrade keeps everything", func(t *testing.T) {
		plan := func(code string) {
			if err := f.db.Model(&models.Subscription{}).Where("tenant_id = ?", company.ID).Update("plan_code", code).Error; err != nil {
				t.Fatal(err)
			}
		}
		plan("pro")
		id := fmt.Sprint(team["id"])
		owner.want(402, "UPGRADE_REQUIRED", "POST", "/connections", connectionBody("team", withSecret))
		owner.want(402, "UPGRADE_REQUIRED", "PUT", "/connections/"+id, connectionBody("team", `,"version":1`))
		owner.want(402, "UPGRADE_REQUIRED", "DELETE", "/connections/"+id, "")
		owner.want(402, "UPGRADE_REQUIRED", "POST", "/actions", actionBody(id, ""))
		owner.want(402, "UPGRADE_REQUIRED", "PUT", fmt.Sprintf("/actions/%v", action["id"]), actionBody(id, `,"version":1`))
		owner.want(402, "UPGRADE_REQUIRED", "DELETE", fmt.Sprintf("/actions/%v", action["id"]), "")
		owner.want(402, "UPGRADE_REQUIRED", "POST", "/actions/test", `{"action":`+actionBody(id, "")+`}`)
		for _, path := range []string{"/connections", "/actions", "/runs"} {
			owner.want(402, "UPGRADE_REQUIRED", "GET", path, "")
		}
		owner.want(402, "UPGRADE_REQUIRED", "POST", run, input)
		plan("business")
		owner.want(200, 0, "POST", run, input)
	})

	t.Run("too many runs have to wait", func(t *testing.T) {
		var got reply
		for range 61 {
			got = owner.call("POST", run, input)
		}
		if got.status != 429 || got.Code != 429.0 || got.header.Get("Retry-After") == "" || !strings.Contains(got.text, "retryAfterSeconds") {
			t.Errorf("got %d %s", got.status, got.text)
		}
		member.want(200, 0, "POST", run, input)
	})

	t.Run("deleting removes what depends on it", func(t *testing.T) {
		owner.want(200, 0, "DELETE", fmt.Sprintf("/connections/%v", team["id"]), "")
		member.want(404, "INTEGRATION_NOT_FOUND", "POST", run, input)
		if len(owner.list("/runs")) == 0 {
			t.Error("the runs are gone")
		}
		if err := f.db.Delete(&models.User{}, member.id).Error; err != nil {
			t.Fatal(err)
		}
		var left int64
		f.db.Table("integration_actions").Where("tenant_id = ?", company.ID).Count(&left)
		if left != 0 {
			t.Errorf("%d actions left", left)
		}
	})
}

func TestIntegrationLimitMySQL(t *testing.T) {
	f := newFixture(t)
	owner := f.user(f.workspace("company", "business"), "owner", "owner")
	statuses := make([]int, 60)
	var group sync.WaitGroup
	for i := range statuses {
		group.Add(1)
		go func() {
			defer group.Done()
			statuses[i] = owner.call("POST", "/connections", connectionBody("team", withSecret)).status
		}()
	}
	group.Wait()
	counts := map[int]int{}
	for _, status := range statuses {
		counts[status]++
	}
	if counts[200] != 50 || counts[409] != 10 {
		t.Fatalf("got %v", counts)
	}
	owner.want(409, "INTEGRATION_LIMIT_REACHED", "POST", "/connections", connectionBody("team", withSecret))
}

func TestIntegrationConcurrentChangesMySQL(t *testing.T) {
	f := newFixture(t)
	owner := f.user(f.workspace("company", "business"), "owner", "owner")
	id := owner.want(200, 0, "POST", "/connections", connectionBody("team", withSecret))["id"]
	var group sync.WaitGroup
	var mu sync.Mutex
	counts := map[int]int{}
	for range 10 {
		group.Add(1)
		go func() {
			defer group.Done()
			status := owner.call("PUT", fmt.Sprintf("/connections/%v", id), connectionBody("team", `,"version":1`)).status
			mu.Lock()
			counts[status]++
			mu.Unlock()
		}()
	}
	group.Wait()
	if counts[200] != 1 || counts[409] != 9 {
		t.Fatalf("got %v", counts)
	}
}
