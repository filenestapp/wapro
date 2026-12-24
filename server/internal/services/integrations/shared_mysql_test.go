package integrations_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/wa-plus/wa-plus-extension/server/internal/api"
	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	applog "github.com/wa-plus/wa-plus-extension/server/internal/logger"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/integrations"
)

// Shared Flows and plugins, from the Admin Portal to a member who runs their action.
func TestSharedTeamActionsMySQL(t *testing.T) {
	f := newFixture(t)
	if err := f.db.AutoMigrate(&models.AdminUser{}, &models.AdminRole{}, &models.AdminSession{}, &models.AdminAPIKey{}, &models.TenantPublicConfig{}); err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{}
	cfg.App.LocaleHeader, cfg.App.DefaultLocale = "Accept-Language", "en"
	tenants := repositories.NewTenantRepository(f.db)
	billing := services.NewBillingService(repositories.NewBillingRepository(f.db), tenants, repositories.NewUserRepository(f.db), nil, cfg)
	adminAuth := services.NewAdminAuthService(repositories.NewAdminUserRepository(f.db), repositories.NewAdminRoleRepository(f.db),
		repositories.NewAdminSessionRepository(f.db), tenants, repositories.NewAdminAPIKeyRepository(f.db))
	router := func(service *integrations.Service) http.Handler {
		return api.NewRouter(api.Dependencies{Database: f.db, AuthService: f.auth, AdminAuthService: adminAuth, BillingService: billing, Config: cfg,
			Integrations: service, Translator: i18n.NewManager("en"), Logger: applog.Initialize(applog.Config{Level: "FATAL"})})
	}
	f.handler = router(f.service)

	company, other, free := f.workspace("company", "business"), f.workspace("other", "business"), f.workspace("free", "free")
	owner, member := f.user(company, "owner", "owner"), f.user(company, "member", "user")
	stranger := f.user(other, "stranger", "owner")
	action := func(user *client, scope, name string) any {
		connection := user.want(200, 0, "POST", "/connections", connectionBody(scope, withSecret))
		body := strings.Replace(actionBody(connection["id"], ""), `"Find"`, `"`+name+`"`, 1)
		return user.want(200, 0, "POST", "/actions", body)["id"]
	}
	team, personal, foreign := action(owner, "team", "Team"), action(owner, "personal", "Personal"), action(stranger, "team", "Foreign")

	admin := func(name, role string, tenant *uint) string {
		row := models.AdminUser{Username: name, Email: name + "@example.test", TenantID: tenant, Role: role, IsSuperAdmin: role == "super_admin", IsActive: true}
		f.create(&row)
		session := models.AdminSession{AdminUserID: row.ID, Token: uuid.NewString(), IsActive: true, ExpiresAt: time.Now().Add(time.Hour)}
		f.create(&session)
		return session.Token
	}
	companyAdmin, platform := admin("staff", "admin", &company.ID), admin("operator", "super_admin", nil)
	call := func(token, method, path, body string) reply {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		f.handler.ServeHTTP(rec, req)
		got := reply{status: rec.Code, text: rec.Body.String()}
		json.Unmarshal(rec.Body.Bytes(), &got)
		return got
	}
	want := func(status int, text, token, method, path, body string) reply {
		t.Helper()
		got := call(token, method, path, body)
		if got.status != status || !strings.Contains(got.text, text) {
			t.Errorf("%s %s: got %d %s, want %d %q", method, path, got.status, got.text, status, text)
		}
		return got
	}

	listOf := func(id uint) string { return fmt.Sprintf("/admin/integrations/actions?tenantId=%d", id) }
	exact := fmt.Sprintf(`"data":[{"id":"%v","name":"Team","kind":"read","connectionName":"Orders","inputs":["contact.phone"]}]`, team)
	want(200, exact, companyAdmin, "GET", "/admin/integrations/actions", "")
	want(200, exact, companyAdmin, "GET", listOf(company.ID), "")
	want(200, exact, platform, "GET", listOf(company.ID), "")
	want(200, fmt.Sprint(foreign), platform, "GET", listOf(other.ID), "")
	want(403, "", companyAdmin, "GET", listOf(other.ID), "")
	want(400, "", platform, "GET", "/admin/integrations/actions", "")
	want(402, "UPGRADE_REQUIRED", platform, "GET", listOf(free.ID), "")
	want(401, "", owner.token, "GET", listOf(company.ID), "")

	settings := func(id uint) string { return fmt.Sprintf("/admin/tenant-public-configs/%d", id) }
	flow := func(id any) string {
		return fmt.Sprintf(`{"enabled":true,"flows":[{"id":"quote","name":"Quote","action":{"actionId":"%v","contextCount":0}}]}`, id)
	}
	plugin := func(id any) string {
		return fmt.Sprintf(`{"enabled":true,"plugins":[{"id":"crm","name":"CRM","actionId":"%v"}]}`, id)
	}
	for _, id := range []any{personal, foreign, "act_unknown", strings.ToUpper(fmt.Sprint(team))} {
		want(400, "Flow 1 (Quote): action.actionId is not a team action of this workspace", companyAdmin, "PUT", settings(company.ID), flow(id))
		want(400, "Plugin 1 (CRM): actionId is not a team action of this workspace", platform, "PUT", settings(company.ID), plugin(id))
	}
	want(400, "webhookUrl is not allowed", companyAdmin, "PUT", settings(company.ID), `{"plugins":[{"name":"CRM","webhookUrl":"https://example.com"}]}`)
	want(400, "global settings have no team actions", platform, "PUT", settings(0), flow(team))
	want(200, "", platform, "PUT", settings(0), `{"flows":[{"id":"hi","action":{"customMessage":"Hi"}}]}`)
	var saved int64
	if err := f.db.Model(&models.TenantPublicConfig{}).Where("tenant_id = ?", company.ID).Count(&saved).Error; err != nil || saved != 0 {
		t.Errorf("a refused change was stored: %d, %v", saved, err)
	}
	want(200, "", companyAdmin, "PUT", settings(company.ID), flow(team))

	// A member gets the Flow and runs its action.
	var shared struct {
		Flows []struct{ Action struct{ ActionID string } }
	}
	pulled := want(200, "", member.token, "GET", "/api/user/sync/public-config", "")
	if err := json.Unmarshal(pulled.Data, &shared); err != nil || len(shared.Flows) != 1 {
		t.Fatalf("pulled %s", pulled.text)
	}
	f.answer = func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"items":[{"no":"A-1"}]}`)
	}
	run := member.want(200, 0, "POST", "/actions/"+shared.Flows[0].Action.ActionID+"/run", `{"input":{"contact":{"phone":"65"}}}`)
	if fmt.Sprint(run["output"]) != "map[no:A-1]" {
		t.Errorf("run %v", run)
	}

	// Without the integration setting everything else can still be shared.
	f.handler = router(nil)
	want(503, "INTEGRATION_UNAVAILABLE", companyAdmin, "GET", listOf(company.ID), "")
	want(503, "INTEGRATION_UNAVAILABLE", companyAdmin, "PUT", settings(company.ID), flow(team))
	want(200, "", companyAdmin, "PUT", settings(company.ID), `{"enabled":true,"flows":[]}`)
}
