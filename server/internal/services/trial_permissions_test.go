package services

// Issue #120: trace Pro trial permissions across plans, roles, verification and refresh.
//
// The tests in this file hold on the branch base (Pro without Flows and Auto-forward) and on
// the #122 policy (Pro with Flows and Auto-forward). Version-independent invariants are always
// asserted. The exact Pro matrix must equal one of the two known policies. Set
// WAPRO_PRO_AUTOMATION_POLICY=target (or baseline) to require a specific one in isolated
// validation, so that a combined candidate cannot pass by silently matching the old matrix.

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"sort"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/config"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// trialMatrixTabs mirrors the 17 panel entries in extension/src/components/navGroups.js, with
// the page permission each one reads (Rules was split from Quick replies and keeps its key).
var trialMatrixTabs = []struct{ tab, page string }{
	{"dashboard", "dashboard"},
	{"todolist", "todolist"},
	{"contacts", "contacts"},
	{"call-logs", "call-logs"},
	{"bulk-message", "bulk-message"},
	{"stats-history", "stats-history"},
	{"knowledge-base", "knowledge-base"},
	{"message-templates", "message-templates"},
	{"media-library", "media-library"},
	{"auto-reply", "knowledge-base"},
	{"workflow", "workflow"},
	{"message-forwarding", "message-forwarding"},
	{"message-stats", "message-stats"},
	{"ai-analysis", "ai-analysis"},
	{"settings", "settings"},
	{"credentials", "credentials"},
	{"plugins", "plugins"},
}

var (
	trialFreeTabs = []string{"contacts", "dashboard", "message-templates", "settings"}
	// Contract §4.1.2: a signed-in Free workspace also gets the limited bulk sends.
	trialSignedInFreeTabs = []string{"bulk-message", "contacts", "dashboard", "message-templates", "settings"}
	// Business integrations: never granted to Pro in either policy.
	trialIntegrationPages = []string{"credentials", "plugins"}
	trialIntegrationOps   = []string{"credentials:update", "plugins:create", "plugins:delete", "plugins:update"}
	// Flows and Auto-forward (#122): granted together or not at all.
	trialAutomationPages = []string{"message-forwarding", "workflow"}
	trialAutomationOps   = []string{"message-forwarding:update", "workflow:create", "workflow:delete", "workflow:update"}
	trialFreeOps         = []string{
		"contactSettings", "contacts:create", "contacts:delete", "contacts:update",
		"message-templates:create", "message-templates:delete", "message-templates:update",
		"quickReply", "screenshot", "settings:update", "smartReply", "translate",
	}
)

const (
	trialPageCount = 16
	trialOpCount   = 36
)

func allowedTabs(pages map[string]bool) []string {
	var out []string
	for _, entry := range trialMatrixTabs {
		if pages[entry.page] {
			out = append(out, entry.tab)
		}
	}
	sort.Strings(out)
	return out
}

func allowedKeys(m map[string]bool) []string {
	var out []string
	for k, v := range m {
		if v {
			out = append(out, k)
		}
	}
	sort.Strings(out)
	return out
}

func without(all []string, drop ...[]string) []string {
	skip := map[string]bool{}
	for _, d := range drop {
		for _, k := range d {
			skip[k] = true
		}
	}
	var out []string
	for _, k := range all {
		if !skip[k] {
			out = append(out, k)
		}
	}
	sort.Strings(out)
	return out
}

func allTabNames() []string {
	out := make([]string, 0, len(trialMatrixTabs))
	for _, e := range trialMatrixTabs {
		out = append(out, e.tab)
	}
	sort.Strings(out)
	return out
}

func businessOpNames() []string {
	return allowedKeys(entitlementsForPlanCode(PlanCodeBusiness).Operations)
}

type trialFixture struct {
	repo *fakeBillingRepo
	svc  *billingService
	now  time.Time
}

func newTrialFixture(t *testing.T) *trialFixture {
	t.Helper()
	cfg := &config.Config{}
	cfg.Security.JWTSecret = "issue-120-jwt-secret"
	cfg.Billing.EntitlementSigningKey = "issue-120-entitlement-secret"
	cfg.Billing.DefaultTrialDays = 14
	repo := newFakeBillingRepo()
	svc := NewBillingService(repo, &fakeTenantRepo{tenants: map[uint]*models.Tenant{}}, &fakeUserRepo{seatsByTenant: map[uint]int64{}}, &fakeStripeClient{}, cfg).(*billingService)
	now := time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC)
	svc.nowFn = func() time.Time { return now }
	return &trialFixture{repo: repo, svc: svc, now: now}
}

func (f *trialFixture) setNow(now time.Time) {
	f.now = now
	f.svc.nowFn = func() time.Time { return now }
}

func (f *trialFixture) seed(tenantID uint, plan, status string, trialEnds, periodEnd *time.Time) {
	f.repo.subsByTenant[tenantID] = &models.Subscription{
		TenantID: tenantID, PlanCode: plan, Status: status, BillingInterval: "month",
		TrialEndsAt: trialEnds, CurrentPeriodEnd: periodEnd,
	}
}

func timePtr(t time.Time) *time.Time { return &t }

// expectedProPolicy returns the exact Pro tab and operation sets for the policy in force, and
// fails when an env-requested policy does not match.
func expectedProPolicy(t *testing.T, proPages map[string]bool) (string, []string, []string) {
	t.Helper()
	tabs, ops := allTabNames(), businessOpNames()
	targetTabs := without(tabs, trialIntegrationPages)
	targetOps := without(ops, trialIntegrationOps)
	baselineTabs := without(tabs, trialIntegrationPages, trialAutomationPages)
	baselineOps := without(ops, trialIntegrationOps, trialAutomationOps)

	observed := "baseline"
	if proPages["workflow"] {
		observed = "target"
	}
	if want := os.Getenv("WAPRO_PRO_AUTOMATION_POLICY"); want != "" && want != observed {
		t.Fatalf("WAPRO_PRO_AUTOMATION_POLICY=%s but Pro snapshot matches %s (workflow=%v)", want, observed, proPages["workflow"])
	}
	if observed == "target" {
		return observed, targetTabs, targetOps
	}
	return observed, baselineTabs, baselineOps
}

func TestTrialPermissionMatrixByPlanState(t *testing.T) {
	ctx := context.Background()
	f := newTrialFixture(t)
	past := f.now.Add(-time.Hour)
	future := f.now.Add(10 * 24 * time.Hour)

	// Tenant IDs: 0 guest, 1 no subscription (Free), 2 active trial, 3 paid Pro, 4 expired
	// trial, 5 Pro past_due within grace, 6 Pro canceled after period end, 7 Business,
	// 8 Business trial, 9 unknown status.
	f.seed(2, PlanCodePro, "trialing", timePtr(future), nil)
	f.seed(3, PlanCodePro, "active", nil, timePtr(future))
	f.seed(4, PlanCodePro, "trialing", timePtr(past), nil)
	f.seed(5, PlanCodePro, "past_due", nil, timePtr(future))
	f.seed(6, PlanCodePro, "canceled", nil, timePtr(past))
	f.seed(7, PlanCodeBusiness, "active", nil, timePtr(future))
	f.seed(8, PlanCodeBusiness, "trialing", timePtr(future), nil)
	f.seed(9, PlanCodePro, "paused", nil, timePtr(future))

	snap := func(tenantID uint) *SubscriptionSnapshot {
		t.Helper()
		s, err := f.svc.GetSubscriptionSnapshot(ctx, tenantID)
		if err != nil {
			t.Fatalf("snapshot tenant %d: %v", tenantID, err)
		}
		if len(s.Pages) != trialPageCount || len(s.Operations) != trialOpCount {
			t.Fatalf("tenant %d: catalog has %d pages / %d operations, want %d / %d", tenantID, len(s.Pages), len(s.Operations), trialPageCount, trialOpCount)
		}
		return s
	}

	if len(trialMatrixTabs) != 17 || len(businessOpNames()) != trialOpCount {
		t.Fatalf("matrix size: %d tabs, %d Business operations", len(trialMatrixTabs), len(businessOpNames()))
	}

	freeLike := map[string]uint{"guest": 0, "free": 1, "expired trial": 4, "canceled after period": 6, "unknown status": 9}
	for name, id := range freeLike {
		s := snap(id)
		if s.EffectivePlanCode != PlanCodeFree {
			t.Errorf("%s: effective plan %q, want free", name, s.EffectivePlanCode)
		}
		wantTabs, wantOps := trialFreeTabs, trialFreeOps
		if id != 0 {
			wantTabs = trialSignedInFreeTabs
			wantOps = append([]string{"bulk-message:create", "bulk-message:send"}, trialFreeOps...)
		}
		if got := allowedTabs(s.Pages); !reflect.DeepEqual(got, wantTabs) {
			t.Errorf("%s: tabs %v, want Free %v", name, got, wantTabs)
		}
		if got := allowedKeys(s.Operations); !reflect.DeepEqual(got, wantOps) {
			t.Errorf("%s: operations %v, want %v", name, got, wantOps)
		}
		if s.Features["bulk_campaigns"] {
			t.Errorf("%s: Free must not have unlimited bulk campaigns", name)
		}
		if id != 0 && s.EntitlementToken == "" {
			t.Errorf("%s: Free tenant should still get a Free lease", name)
		}
	}
	// An expired trial keeps its stored plan code for display: the UI must read effectivePlanCode.
	if s := snap(4); s.PlanCode != PlanCodePro || s.Status != "trialing" {
		t.Errorf("expired trial reports plan %q status %q, want stored pro/trialing", s.PlanCode, s.Status)
	}

	for name, id := range map[string]uint{"business": 7, "business trial": 8} {
		s := snap(id)
		if got := allowedTabs(s.Pages); len(got) != 17 {
			t.Errorf("%s: %d/17 tabs %v", name, len(got), got)
		}
		if got := allowedKeys(s.Operations); len(got) != trialOpCount {
			t.Errorf("%s: %d/36 operations", name, len(got))
		}
	}

	trial, paid, grace := snap(2), snap(3), snap(5)
	for name, s := range map[string]*SubscriptionSnapshot{"trial": trial, "paid": paid, "past_due grace": grace} {
		if s.EffectivePlanCode != PlanCodePro {
			t.Fatalf("%s: effective plan %q, want pro", name, s.EffectivePlanCode)
		}
	}
	if !reflect.DeepEqual(trial.Pages, paid.Pages) || !reflect.DeepEqual(trial.Operations, paid.Operations) || !reflect.DeepEqual(trial.Features, paid.Features) {
		t.Fatalf("active Pro trial and paid Pro differ:\ntrial %v\npaid  %v", allowedKeys(trial.Pages), allowedKeys(paid.Pages))
	}
	if !reflect.DeepEqual(grace.Pages, paid.Pages) {
		t.Errorf("past_due within grace differs from paid Pro")
	}

	for _, p := range trialIntegrationPages {
		if trial.Pages[p] {
			t.Errorf("Pro grants Business page %q", p)
		}
	}
	for _, op := range trialIntegrationOps {
		if trial.Operations[op] {
			t.Errorf("Pro grants Business operation %q", op)
		}
	}
	if trial.Features["plugins_webhooks"] {
		t.Error("Pro grants plugins_webhooks")
	}
	// Flows and Auto-forward pages and their four operations move together.
	flows := trial.Pages["workflow"]
	for _, k := range trialAutomationPages {
		if trial.Pages[k] != flows {
			t.Errorf("Pro page %q=%v differs from workflow=%v", k, trial.Pages[k], flows)
		}
	}
	for _, k := range trialAutomationOps {
		if trial.Operations[k] != flows {
			t.Errorf("Pro operation %q=%v differs from workflow page=%v", k, trial.Operations[k], flows)
		}
	}

	policy, wantTabs, wantOps := expectedProPolicy(t, trial.Pages)
	if got := allowedTabs(trial.Pages); !reflect.DeepEqual(got, wantTabs) {
		t.Errorf("Pro (%s) tabs %d %v, want %d %v", policy, len(got), got, len(wantTabs), wantTabs)
	}
	if got := allowedKeys(trial.Operations); !reflect.DeepEqual(got, wantOps) {
		t.Errorf("Pro (%s) operations %d %v, want %d %v", policy, len(got), got, len(wantOps), wantOps)
	}
	t.Logf("Pro policy %s: %d/17 tabs, %d/36 operations", policy, len(wantTabs), len(wantOps))

	// Server-side gates (402 UPGRADE_REQUIRED) follow features, not pages.
	for _, c := range []struct {
		tenant  uint
		feature string
		allowed bool
	}{
		{2, "cloud_sync", true}, {2, "cloud_media", true}, {2, "plugins_webhooks", false},
		{3, "plugins_webhooks", false}, {4, "cloud_sync", false}, {1, "cloud_media", false},
		{7, "plugins_webhooks", true},
	} {
		err := f.svc.CheckFeature(ctx, c.tenant, c.feature)
		if c.allowed && err != nil {
			t.Errorf("tenant %d feature %s: %v, want allowed", c.tenant, c.feature, err)
		}
		if !c.allowed && !errors.Is(err, ErrUpgradeRequired) {
			t.Errorf("tenant %d feature %s: %v, want ErrUpgradeRequired", c.tenant, c.feature, err)
		}
	}
}

// Exhausted AI credits are a quota state (429 AI_QUOTA_EXCEEDED), not a plan lock: the AI
// pages and operations stay granted.
func TestTrialPermissionsExhaustedCreditsAreNotPlanLocks(t *testing.T) {
	ctx := context.Background()
	f := newTrialFixture(t)
	f.seed(2, PlanCodePro, "trialing", timePtr(f.now.Add(24*time.Hour)), nil)
	f.repo.subsByTenant[2].AICreditsLimit = 10

	if _, _, err := f.svc.ConsumeAICredits(ctx, 2, 1, "ai.translator", 10); err != nil {
		t.Fatalf("first consume: %v", err)
	}
	remaining, limit, err := f.svc.ConsumeAICredits(ctx, 2, 1, "ai.translator", 1)
	if !errors.Is(err, ErrAIQuotaExceeded) || remaining != 0 || limit != 10 {
		t.Fatalf("exhausted consume = (%d, %d, %v), want (0, 10, ErrAIQuotaExceeded)", remaining, limit, err)
	}
	s, err := f.svc.GetSubscriptionSnapshot(ctx, 2)
	if err != nil {
		t.Fatal(err)
	}
	if s.AICreditsRemaining != 0 || !s.Features["ai"] || !s.Pages["ai-analysis"] || !s.Operations["ai-analysis:run"] || !s.Operations["translate"] {
		t.Errorf("exhausted credits changed plan grants: remaining=%d ai=%v page=%v run=%v translate=%v",
			s.AICreditsRemaining, s.Features["ai"], s.Pages["ai-analysis"], s.Operations["ai-analysis:run"], s.Operations["translate"])
	}
}

type trialRoleRepo struct {
	authTestRoleRepo
	perm *models.WhatsAppRolePermission
	err  error
}

func (r *trialRoleRepo) GetRolePermission(ctx context.Context, roleID uint) (*models.WhatsAppRolePermission, error) {
	return r.perm, r.err
}

func newTrialAuth(t *testing.T, billing BillingService, user *models.User, role *trialRoleRepo) *AuthService {
	t.Helper()
	auth := NewAuthService(&authTestUserRepo{user: user}, nil, role, "issue-120-auth-secret", time.Hour, time.Hour, 0)
	auth.SetBillingService(WithVerifiedEmailEntitlements(billing, auth))
	return auth
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// A restricted member's role is intersected with the plan on /auth/permissions. Role denials
// stay denied on Pro trial and Business; the plan still denies what the role allows.
func TestTrialPermissionsRestrictedRoleIntersection(t *testing.T) {
	ctx := context.Background()
	f := newTrialFixture(t)
	f.seed(2, PlanCodePro, "trialing", timePtr(f.now.Add(24*time.Hour)), nil)
	f.seed(7, PlanCodeBusiness, "active", nil, timePtr(f.now.Add(24*time.Hour)))

	roleID := uint(41)
	rolePages := defaultExtensionPages()
	rolePages["bulk-message"] = false
	rolePages["workflow"] = false
	roleOps := defaultExtensionOperations()
	roleOps["bulk-message:send"] = false
	roleOps["workflow:create"] = false
	role := &trialRoleRepo{perm: &models.WhatsAppRolePermission{
		RoleID: roleID, PagesJSON: mustJSON(t, rolePages), OperationsJSON: mustJSON(t, roleOps),
	}}

	for _, tenant := range []uint{2, 7} {
		member := &models.User{BaseModel: models.BaseModel{ID: 90}, TenantID: tenant, Role: "user", Status: "active", WhatsAppRoleID: &roleID}
		auth := newTrialAuth(t, f.svc, member, role)
		perms, err := auth.PermissionsForUser(ctx, member.ID)
		if err != nil {
			t.Fatal(err)
		}
		plan, _ := f.svc.GetSubscriptionSnapshot(ctx, tenant)
		for _, k := range []string{"bulk-message", "workflow"} {
			if perms.Pages[k] {
				t.Errorf("tenant %d: role-denied page %q granted", tenant, k)
			}
		}
		for _, k := range []string{"bulk-message:send", "workflow:create"} {
			if perms.Operations[k] {
				t.Errorf("tenant %d: role-denied operation %q granted", tenant, k)
			}
		}
		for k, allowed := range plan.Pages {
			if perms.Pages[k] && !allowed {
				t.Errorf("tenant %d: page %q granted beyond plan", tenant, k)
			}
		}
		for k, allowed := range plan.Operations {
			if perms.Operations[k] && !allowed {
				t.Errorf("tenant %d: operation %q granted beyond plan", tenant, k)
			}
		}
		if !perms.Pages["contacts"] || !perms.Operations["contacts:sync"] {
			t.Errorf("tenant %d: role and plan both allow contacts, got page=%v sync=%v", tenant, perms.Pages["contacts"], perms.Operations["contacts:sync"])
		}
		if _, ok := perms.Pages["destiny"]; ok {
			t.Errorf("tenant %d: role-only key destiny leaked into the plan-filtered result", tenant)
		}
		if len(perms.Pages) != trialPageCount || len(perms.Operations) != trialOpCount {
			t.Errorf("tenant %d: %d pages / %d operations after intersection", tenant, len(perms.Pages), len(perms.Operations))
		}

		// Divergence D1 source: the subscription snapshot and its offline lease carry plan
		// entitlements only. A client that publishes them as permissions drops role denials.
		if !plan.Pages["bulk-message"] || !plan.Operations["bulk-message:send"] {
			t.Fatalf("tenant %d: plan should grant bulk-message", tenant)
		}
		claims := &EntitlementClaims{}
		if _, err := jwt.ParseWithClaims(plan.EntitlementToken, claims, func(*jwt.Token) (any, error) {
			return f.svc.signingSecret, nil
		}, jwt.WithTimeFunc(func() time.Time { return f.now })); err != nil {
			t.Fatalf("tenant %d: lease: %v", tenant, err)
		}
		if !reflect.DeepEqual(claims.Pages, plan.Pages) || !claims.Pages["bulk-message"] {
			t.Errorf("tenant %d: lease pages differ from plan pages or carry role state", tenant)
		}
	}
}

// D2 (resolved by #131): Auto-forward is in the role catalog. The page and its operation are
// denied independently, a locked role keeps no forwarding access, a full role keeps what the
// plan allows, and a stored role map saved before the keys existed must opt in explicitly.
func TestTrialPermissionsRoleCatalogControlsAutoForward(t *testing.T) {
	ctx := context.Background()
	f := newTrialFixture(t)
	future := f.now.Add(10 * 24 * time.Hour)
	// Tenant IDs: 1 Free, 2 Pro trial, 3 paid Pro, 4 expired trial, 7 Business, 8 Business trial.
	f.seed(2, PlanCodePro, "trialing", timePtr(future), nil)
	f.seed(3, PlanCodePro, "active", nil, timePtr(future))
	f.seed(4, PlanCodePro, "trialing", timePtr(f.now.Add(-time.Hour)), nil)
	f.seed(7, PlanCodeBusiness, "active", nil, timePtr(future))
	f.seed(8, PlanCodeBusiness, "trialing", timePtr(future), nil)

	const page, op = "message-forwarding", "message-forwarding:update"
	if !defaultExtensionPages()[page] || !defaultExtensionOperations()[op] {
		t.Fatalf("role catalog must offer %s and %s", page, op)
	}

	catalog := func(value bool, drop ...string) (map[string]bool, map[string]bool) {
		pages, ops := map[string]bool{}, map[string]bool{}
		for k := range defaultExtensionPages() {
			pages[k] = value
		}
		for k := range defaultExtensionOperations() {
			ops[k] = value
		}
		for _, k := range drop {
			delete(pages, k)
			delete(ops, k)
		}
		return pages, ops
	}
	stored := func(pages, ops map[string]bool) *trialRoleRepo {
		// Legacy columns all allowed: they only matter when no operations map is stored.
		perm := &models.WhatsAppRolePermission{RoleID: 50, SmartReply: true, Translate: true, Screenshot: true, QuickReply: true, MessageFunctions: true}
		if pages != nil {
			perm.PagesJSON = mustJSON(t, pages)
		}
		if ops != nil {
			perm.OperationsJSON = mustJSON(t, ops)
		}
		return &trialRoleRepo{perm: perm}
	}

	fullPages, fullOps := catalog(true)
	lockedPages, lockedOps := catalog(false)
	legacyFullPages, legacyFullOps := catalog(true, page, op)
	legacyLockedPages, legacyLockedOps := catalog(false, page, op)
	pageDeniedPages, pageDeniedOps := catalog(true)
	pageDeniedPages[page] = false
	opDeniedPages, opDeniedOps := catalog(true)
	opDeniedOps[op] = false

	type want int
	const (
		plan   want = iota // follows the plan
		denied             // denied on every plan
	)
	cases := []struct {
		name         string
		role         *trialRoleRepo // nil: no WhatsApp role assigned
		owner        bool
		page, op     want
		othersByPlan bool // every other key equals the plan
		nothingElse  bool // every other key denied
	}{
		{name: "owner without role", owner: true, page: plan, op: plan, othersByPlan: true},
		{name: "member without role", page: plan, op: plan, othersByPlan: true},
		{name: "role without stored permissions", role: &trialRoleRepo{err: gorm.ErrRecordNotFound}, page: plan, op: plan, othersByPlan: true},
		{name: "full role", role: stored(fullPages, fullOps), page: plan, op: plan, othersByPlan: true},
		{name: "locked role", role: stored(lockedPages, lockedOps), page: denied, op: denied, nothingElse: true},
		{name: "page denied only", role: stored(pageDeniedPages, pageDeniedOps), page: denied, op: plan, othersByPlan: true},
		{name: "operation denied only", role: stored(opDeniedPages, opDeniedOps), page: plan, op: denied, othersByPlan: true},
		{name: "legacy full role without forwarding keys", role: stored(legacyFullPages, legacyFullOps), page: denied, op: denied, othersByPlan: true},
		{name: "legacy locked role without forwarding keys", role: stored(legacyLockedPages, legacyLockedOps), page: denied, op: denied, nothingElse: true},
		{name: "legacy row without stored maps", role: stored(nil, nil), page: denied, op: denied, othersByPlan: true},
	}

	for _, tenant := range []uint{1, 2, 3, 4, 7, 8} {
		planSnap, err := f.svc.GetSubscriptionSnapshot(ctx, tenant)
		if err != nil {
			t.Fatal(err)
		}
		if business := tenant == 7 || tenant == 8; business && (!planSnap.Pages[page] || !planSnap.Operations[op]) {
			t.Fatalf("tenant %d: Business plan must grant Auto-forward", tenant)
		}
		if free := tenant == 1 || tenant == 4; free && (planSnap.Pages[page] || planSnap.Operations[op]) {
			t.Fatalf("tenant %d: Free plan must not grant Auto-forward", tenant)
		}
		for _, c := range cases {
			user := &models.User{BaseModel: models.BaseModel{ID: 92}, TenantID: tenant, Role: "user", Status: "active"}
			if c.owner {
				user.Role = "owner"
			}
			repo := c.role
			if repo == nil {
				repo = &trialRoleRepo{}
			} else {
				roleID := uint(50)
				user.WhatsAppRoleID = &roleID
			}
			perms, err := newTrialAuth(t, f.svc, user, repo).PermissionsForUser(ctx, user.ID)
			if err != nil {
				t.Fatalf("tenant %d %s: %v", tenant, c.name, err)
			}
			check := func(kind, key string, w want, got, byPlan bool) {
				t.Helper()
				expected := byPlan && w == plan
				if got != expected {
					t.Errorf("tenant %d %s: %s %q=%v, want %v", tenant, c.name, kind, key, got, expected)
				}
			}
			check("page", page, c.page, perms.Pages[page], planSnap.Pages[page])
			check("operation", op, c.op, perms.Operations[op], planSnap.Operations[op])
			for k, byPlan := range planSnap.Pages {
				if k == page {
					continue
				}
				if (c.othersByPlan && perms.Pages[k] != byPlan) || (c.nothingElse && perms.Pages[k]) {
					t.Errorf("tenant %d %s: page %q=%v (plan %v)", tenant, c.name, k, perms.Pages[k], byPlan)
				}
			}
			for k, byPlan := range planSnap.Operations {
				if k == op {
					continue
				}
				if (c.othersByPlan && perms.Operations[k] != byPlan) || (c.nothingElse && perms.Operations[k]) {
					t.Errorf("tenant %d %s: operation %q=%v (plan %v)", tenant, c.name, k, perms.Operations[k], byPlan)
				}
			}
		}
	}

	// Verification required: even a full role falls back to Free, which has no Auto-forward.
	roleID := uint(50)
	member := &models.User{BaseModel: models.BaseModel{ID: 93}, TenantID: 7, Role: "user", Status: "active", WhatsAppRoleID: &roleID}
	auth := newTrialAuth(t, f.svc, member, stored(fullPages, fullOps))
	auth.SetRequireVerifiedEmail(true)
	gated, err := auth.PermissionsForUser(ctx, member.ID)
	if err != nil {
		t.Fatal(err)
	}
	if gated.Pages[page] || gated.Operations[op] || !reflect.DeepEqual(allowedTabs(gated.Pages), trialFreeTabs) {
		t.Errorf("verification required: forwarding page=%v op=%v tabs %v, want Free", gated.Pages[page], gated.Operations[op], allowedTabs(gated.Pages))
	}
}

// Editor save → permission refresh: a role saved through the role service is re-read on the next
// /auth/permissions call, so an explicit denial or a later opt-in applies without a new sign-in.
func TestTrialPermissionsAutoForwardRoleSaveAndRefresh(t *testing.T) {
	ctx := context.Background()
	f := newTrialFixture(t)
	f.seed(7, PlanCodeBusiness, "active", nil, timePtr(f.now.Add(24*time.Hour)))

	roleID := uint(51)
	repo := &storingRoleRepo{}
	roles := NewWhatsAppRoleService(repo)
	member := &models.User{BaseModel: models.BaseModel{ID: 94}, TenantID: 7, Role: "user", Status: "active", WhatsAppRoleID: &roleID}
	auth := newTrialAuth(t, f.svc, member, &trialRoleRepo{})
	auth.roleRepo = repo
	read := func(step string) (bool, bool) {
		t.Helper()
		p, err := auth.PermissionsForUser(ctx, member.ID)
		if err != nil {
			t.Fatalf("%s: %v", step, err)
		}
		return p.Pages["message-forwarding"], p.Operations["message-forwarding:update"]
	}
	save := func(step string, pages, ops map[string]bool) {
		t.Helper()
		if err := roles.UpdateRolePermissions(ctx, 7, roleID, &RolePermissionDTO{Pages: pages, Operations: ops}); err != nil {
			t.Fatalf("%s: %v", step, err)
		}
	}

	if pg, op := read("no stored permissions"); !pg || !op {
		t.Fatalf("role without stored permissions: page=%v op=%v, want plan (true)", pg, op)
	}
	// A client that predates the catalog keys saves maps without them: denied.
	save("legacy save", map[string]bool{"dashboard": true}, map[string]bool{"contacts:sync": true})
	if pg, op := read("legacy save"); pg || op {
		t.Errorf("legacy save without forwarding keys: page=%v op=%v, want denied", pg, op)
	}
	dto, err := roles.GetRolePermissions(ctx, 7, roleID)
	if err != nil {
		t.Fatal(err)
	}
	if v, ok := dto.Pages["message-forwarding"]; !ok || v {
		t.Errorf("editor reload: page key present=%v value=%v, want explicit false", ok, v)
	}
	if v, ok := dto.Operations["message-forwarding:update"]; !ok || v {
		t.Errorf("editor reload: operation key present=%v value=%v, want explicit false", ok, v)
	}
	// Explicit opt-in of the page only.
	save("page opt-in", map[string]bool{"message-forwarding": true}, map[string]bool{"message-forwarding:update": false})
	if pg, op := read("page opt-in"); !pg || op {
		t.Errorf("page opt-in: page=%v op=%v, want true/false", pg, op)
	}
	save("full opt-in", map[string]bool{"message-forwarding": true}, map[string]bool{"message-forwarding:update": true})
	if pg, op := read("full opt-in"); !pg || !op {
		t.Errorf("full opt-in: page=%v op=%v, want true/true", pg, op)
	}
	save("explicit denial", map[string]bool{"message-forwarding": false}, map[string]bool{"message-forwarding:update": false})
	if pg, op := read("explicit denial"); pg || op {
		t.Errorf("explicit denial: page=%v op=%v, want denied", pg, op)
	}
}

// Sign-in → trial → refresh → expiry → payment, with verification enforcement, for one owner.
// Every /auth/permissions read recomputes from the effective plan; a previously locked session
// unlocks on the next refresh without a new sign-in.
func TestTrialPermissionsSessionSequence(t *testing.T) {
	ctx := context.Background()
	f := newTrialFixture(t)
	owner := &models.User{BaseModel: models.BaseModel{ID: 77}, TenantID: 5, Role: "owner", Status: "active"}
	auth := newTrialAuth(t, f.svc, owner, &trialRoleRepo{})
	read := func(step string) *ExtensionPermissionSet {
		t.Helper()
		p, err := auth.PermissionsForUser(ctx, owner.ID)
		if err != nil {
			t.Fatalf("%s: %v", step, err)
		}
		return p
	}

	// Before any subscription row exists: Free.
	if got := allowedTabs(read("no subscription").Pages); !reflect.DeepEqual(got, trialSignedInFreeTabs) {
		t.Fatalf("no subscription: tabs %v", got)
	}
	// Workspace creation starts the trial.
	sub, err := f.svc.EnsureTenantSubscription(ctx, 5, true)
	if err != nil || sub.PlanCode != PlanCodePro || sub.Status != "trialing" || sub.TrialEndsAt == nil {
		t.Fatalf("trial start: %+v %v", sub, err)
	}
	trial := read("trial")
	snap, _ := f.svc.GetSubscriptionSnapshot(ctx, 5)
	if !reflect.DeepEqual(trial.Pages, snap.Pages) || !reflect.DeepEqual(trial.Operations, snap.Operations) {
		t.Errorf("owner without role: /auth/permissions differs from the subscription snapshot")
	}
	_, wantTabs, _ := expectedProPolicy(t, snap.Pages)
	if got := allowedTabs(trial.Pages); !reflect.DeepEqual(got, wantTabs) {
		t.Errorf("trial tabs %v, want %v", got, wantTabs)
	}

	// Verification enforced and unconfirmed (no identity repository: fail closed).
	auth.SetRequireVerifiedEmail(true)
	if got := allowedTabs(read("verification required").Pages); !reflect.DeepEqual(got, trialFreeTabs) {
		t.Errorf("verification required: tabs %v, want Free", got)
	}
	gated, err := auth.billingService.GetSubscriptionSnapshot(ctx, 5)
	if err != nil || !gated.EmailVerificationRequired || gated.EntitlementToken != "" || gated.PlanCode != PlanCodePro || gated.EffectivePlanCode != PlanCodeFree {
		t.Errorf("verification snapshot: %+v %v", gated, err)
	}
	auth.SetRequireVerifiedEmail(false)

	// Expiry: next refresh is Free without a new sign-in.
	f.setNow(sub.TrialEndsAt.Add(time.Minute))
	if got := allowedTabs(read("expired").Pages); !reflect.DeepEqual(got, trialSignedInFreeTabs) {
		t.Errorf("expired trial: tabs %v, want Free", got)
	}
	// Payment: subscription becomes active Pro; previously locked session unlocks on refresh.
	f.repo.subsByTenant[5].Status = "active"
	f.repo.subsByTenant[5].CurrentPeriodEnd = timePtr(f.now.Add(30 * 24 * time.Hour))
	paid := read("paid")
	if !reflect.DeepEqual(paid.Pages, trial.Pages) || !reflect.DeepEqual(paid.Operations, trial.Operations) {
		t.Errorf("paid Pro after expiry differs from active trial")
	}
	// Upgrade to Business: everything.
	f.repo.subsByTenant[5].PlanCode = PlanCodeBusiness
	if got := allowedTabs(read("business").Pages); len(got) != 17 {
		t.Errorf("business: %d/17 tabs", len(got))
	}
}

type unavailablePlan struct {
	BillingService
	snapshot *SubscriptionSnapshot
	err      error
}

func (b unavailablePlan) GetUserSubscriptionSnapshot(ctx context.Context, user *models.User) (*SubscriptionSnapshot, error) {
	return b.GetSubscriptionSnapshot(ctx, user.TenantID)
}

func (b unavailablePlan) GetSubscriptionSnapshot(context.Context, uint) (*SubscriptionSnapshot, error) {
	return b.snapshot, b.err
}

// No billing response can substitute a role's unfiltered catalog for the plan.
func TestTrialPermissionsBillingReadFailure(t *testing.T) {
	ctx := context.Background()
	owner := &models.User{BaseModel: models.BaseModel{ID: 78}, TenantID: 6, Role: "owner", Status: "active"}
	paid, _ := (snapshotBilling{}).GetSubscriptionSnapshot(ctx, owner.TenantID)
	other, _ := (snapshotBilling{}).GetSubscriptionSnapshot(ctx, owner.TenantID+1)
	for name, billing := range map[string]BillingService{
		"no service":          nil,
		"read error":          failingSnapshotBilling{},
		"no snapshot":         unavailablePlan{},
		"error with data":     unavailablePlan{snapshot: paid, err: errors.New("incomplete read")},
		"different workspace": unavailablePlan{snapshot: other},
		"empty plan":          unavailablePlan{snapshot: &SubscriptionSnapshot{TenantID: owner.TenantID}},
	} {
		t.Run(name, func(t *testing.T) {
			auth := newTrialAuth(t, billing, owner, &trialRoleRepo{})
			for _, enforce := range []bool{false, true} {
				auth.SetRequireVerifiedEmail(enforce)
				got, err := auth.PermissionsForUser(ctx, owner.ID)
				if err != nil || !reflect.DeepEqual(*got, FreeGuestPermissionSet()) {
					t.Fatalf("verification %t: permissions must match Free, got %v, %v", enforce, got, err)
				}
			}
			auth.SetRequireVerifiedEmail(false)
			auth.SetBillingService(snapshotBilling{})
			got, err := auth.PermissionsForUser(ctx, owner.ID)
			if err != nil || !reflect.DeepEqual(got.Pages, paid.Pages) || !reflect.DeepEqual(got.Operations, paid.Operations) {
				t.Fatalf("fresh paid plan must restore access: %v", err)
			}
		})
	}
}

func TestTrialPermissionsFreeFallbackPreservesDenials(t *testing.T) {
	ctx := context.Background()
	roleID := uint(12)
	role := &trialRoleRepo{perm: &models.WhatsAppRolePermission{RoleID: roleID,
		PagesJSON:      `{"contacts":false,"plugins":true}`,
		OperationsJSON: `{"contacts:create":false,"plugins:create":true}`}}
	member := &models.User{BaseModel: models.BaseModel{ID: 79}, TenantID: 6, WhatsAppRoleID: &roleID, Role: "user", Status: "active"}
	auth := newTrialAuth(t, failingSnapshotBilling{}, member, role)
	want := FreeGuestPermissionSet()
	want.Pages["contacts"] = false
	want.Operations["contacts:create"] = false
	for _, enforce := range []bool{false, true} {
		auth.SetRequireVerifiedEmail(enforce)
		got, err := auth.PermissionsForUser(ctx, member.ID)
		if err != nil || !reflect.DeepEqual(*got, want) {
			t.Fatalf("verification %t: expected restricted Free, got %v, %v", enforce, got, err)
		}
	}
	member.TenantID = 0
	auth.SetBillingService(snapshotBilling{})
	guest, err := auth.PermissionsForUser(ctx, member.ID)
	if err != nil || !reflect.DeepEqual(*guest, FreeGuestPermissionSet()) {
		t.Fatalf("guest must keep the server Free defaults: %v, %v", guest, err)
	}
}
