package admin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

type seatPlan struct {
	services.BillingService
	seats int
}

func (p seatPlan) GetUserSubscriptionSnapshot(ctx context.Context, user *models.User) (*services.SubscriptionSnapshot, error) {
	return p.GetSubscriptionSnapshot(ctx, user.TenantID)
}

func (p seatPlan) GetSubscriptionSnapshot(_ context.Context, tenantID uint) (*services.SubscriptionSnapshot, error) {
	return &services.SubscriptionSnapshot{TenantID: tenantID, SeatLimit: p.seats}, nil
}

func TestAdminUserSeatsAndRolesMySQL(t *testing.T) {
	db := openScopeTestDB(t)
	if err := db.AutoMigrate(&models.SeatInvitation{}, &models.User{}, &models.Tenant{}, &models.WhatsAppRole{}, &models.AccountEmailBudget{}, &models.EmailVerificationCode{}); err != nil {
		t.Fatal(err)
	}
	insert := func(v any) {
		t.Helper()
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	home := models.Tenant{ExternalID: "home", Code: "home", IsActive: true}
	other := models.Tenant{ExternalID: "other", Code: "other", IsActive: true}
	insert(&home)
	insert(&other)
	sales := models.WhatsAppRole{TenantID: home.ID, Name: "Sales", IsDefault: true}
	support := models.WhatsAppRole{TenantID: home.ID, Name: "Support"}
	foreign := models.WhatsAppRole{TenantID: other.ID, Name: "Other", IsDefault: true}
	insert(&sales)
	insert(&support)
	insert(&foreign)
	// The owner has no WhatsApp yet, so no seat is used.
	owner := models.User{TenantID: home.ID, Role: "owner", Status: "active", Email: "owner@example.test", ExternalID: "acct:home"}
	insert(&owner)

	auth := services.NewAuthService(repositories.NewUserRepository(db), repositories.NewTenantRepository(db), nil, "secret", 0, 0, 0)
	auth.SetBillingService(seatPlan{seats: 2})
	h := NewAdminUsersHandler(db, i18n.NewManager("en"))
	h.authorizeWrite = func(*gorm.DB, repositories.AdminWriteCredential) error { return nil }
	h.SetSeatPolicy(auth.SeatPolicy)
	actor := &models.AdminUser{TenantID: &home.ID}
	engine := gin.New()
	engine.Use(func(c *gin.Context) { c.Set(string(middleware.AdminUserContextKey), actor) })
	engine.POST("/users", h.Create)
	engine.PUT("/users/:id", h.Update)
	engine.GET("/users/:id", h.Get)
	send := func(method, url, body string) (int, string, UserResponse) {
		r := httptest.NewRequest(method, url, strings.NewReader(body))
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, r)
		var answer struct {
			Data UserResponse `json:"data"`
		}
		_ = json.Unmarshal(w.Body.Bytes(), &answer)
		return w.Code, w.Body.String(), answer.Data
	}
	n := 0
	create := func(id, extra string) (int, string, UserResponse) {
		n++
		return send("POST", "/users", fmt.Sprintf(`{"tenantId":%d,"externalId":%q,"email":"u%d@example.test","password":"password"%s}`, home.ID, id, n, extra))
	}
	stored := func(id uint) models.User {
		t.Helper()
		var u models.User
		if err := db.First(&u, id).Error; err != nil {
			t.Fatal(err)
		}
		return u
	}
	want := func(step string, status, code int, body, contains string) {
		t.Helper()
		if code != status || !strings.Contains(body, contains) {
			t.Fatalf("%s: got %d %s, want %d with %q", step, code, body, status, contains)
		}
	}

	// Without a role the seat gets the default one, and the number is stored as the extension sends it.
	code, body, first := create("+65 8000-1111", "")
	want("first seat", 200, code, body, `"externalId":"6580001111@c.us"`)
	if got := stored(first.ID); got.WhatsAppRoleID == nil || *got.WhatsAppRoleID != sales.ID {
		t.Fatalf("no default role: %+v", got.WhatsAppRoleID)
	}
	code, body, _ = create("6580001111", "")
	want("same number", 409, code, body, "")
	code, body, _ = create("alice", "")
	want("no number", 400, code, body, "country code")
	code, body, _ = create("6580009999", `,"status":"Active "`)
	want("unknown status", 400, code, body, "")

	code, body, _ = create("6580002222", fmt.Sprintf(`,"whatsappRoleId":%d`, foreign.ID))
	want("role of another workspace", 400, code, body, "does not belong")
	code, body, second := create("6580002222", fmt.Sprintf(`,"whatsappRoleId":%d`, support.ID))
	want("second seat", 200, code, body, fmt.Sprintf(`"whatsappRoleId":%d`, support.ID))

	// Both seats are used: no third one, unless it is inactive.
	code, body, _ = create("6580003333", "")
	want("third seat", 402, code, body, "SEAT_LIMIT_REACHED")
	code, body, third := create("6580003333", `,"status":"inactive"`)
	want("inactive user", 200, code, body, "")
	url := func(u UserResponse) string { return fmt.Sprintf("/users/%d", u.ID) }
	code, body, _ = send("PUT", url(third), `{"status":"active"}`)
	want("enable over the limit", 402, code, body, "SEAT_LIMIT_REACHED")
	if stored(third.ID).Status != "inactive" {
		t.Fatal("a refused change was saved")
	}

	// A role change signs the user out; an unchanged role does not.
	before := stored(second.ID).CredentialVersion
	code, body, _ = send("PUT", url(second), fmt.Sprintf(`{"whatsappRoleId":%d,"displayName":"B"}`, support.ID))
	want("same role", 200, code, body, "")
	if got := stored(second.ID); got.CredentialVersion != before || got.DisplayName != "B" {
		t.Fatalf("unchanged role: %+v", got)
	}
	code, body, _ = send("PUT", url(second), `{"whatsappRoleId":null}`)
	want("clear role", 200, code, body, `"whatsappRoleId":null`)
	if got := stored(second.ID); got.WhatsAppRoleID != nil || got.CredentialVersion != before+1 {
		t.Fatalf("cleared role: %+v", got)
	}
	code, body, _ = send("PUT", url(second), fmt.Sprintf(`{"whatsappRoleId":%d}`, foreign.ID))
	want("change to a role of another workspace", 400, code, body, "does not belong")
	code, body, _ = send("PUT", url(second), fmt.Sprintf(`{"tenantId":%d}`, other.ID))
	want("move by a workspace admin", 403, code, body, "")

	// The owner has no role, whoever asks. Other fields can still change.
	ownerURL := fmt.Sprintf("/users/%d", owner.ID)
	code, body, _ = send("PUT", ownerURL, fmt.Sprintf(`{"whatsappRoleId":%d}`, support.ID))
	want("role for the owner", 409, code, body, "cannot have a WhatsApp role")
	code, body, _ = send("PUT", ownerURL, `{"whatsappRoleId":0}`)
	want("0 for the owner", 200, code, body, `"whatsappRoleId":null`)
	code, body, _ = send("PUT", ownerURL, `{"whatsappRoleId":null,"displayName":"Boss"}`)
	want("owner without role", 200, code, body, "Boss")
	if stored(owner.ID).WhatsAppRoleID != nil {
		t.Fatal("the owner got a role")
	}

	// Disabling frees the seat. Two changes at once cannot both take it.
	code, body, _ = send("PUT", url(second), `{"status":"inactive"}`)
	want("disable", 200, code, body, "")
	codes := make([]int, 2)
	var wg sync.WaitGroup
	for i, u := range []UserResponse{second, third} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i], _, _ = send("PUT", url(u), `{"status":"active"}`)
		}()
	}
	wg.Wait()
	if codes[0]+codes[1] != 200+402 {
		t.Fatalf("two enables for one seat: %v", codes)
	}

	// The portal and the extension compete for the last seat as well.
	loser := second
	if codes[0] == 200 {
		loser = third
	}
	winner := second.ID + third.ID - loser.ID
	code, body, _ = send("PUT", fmt.Sprintf("/users/%d", winner), `{"status":"inactive"}`)
	want("free a seat", 200, code, body, "")
	var bindErr error
	var portalCode int
	wg.Add(2)
	go func() {
		defer wg.Done()
		portalCode, _, _ = create("6580008888", "")
	}()
	go func() {
		defer wg.Done()
		// The owner binds the first number of the owner's own account.
		_, bindErr = auth.BindWhatsAppAccount(context.Background(), owner.ID, services.BindWhatsAppRequest{ExternalID: "6580009000@c.us"})
	}()
	wg.Wait()
	if (portalCode == 200) == (bindErr == nil) || (portalCode != 200 && portalCode != 402) ||
		(bindErr != nil && !errors.Is(bindErr, services.ErrSeatLimitReached)) {
		t.Fatalf("portal and extension for one seat: %d, %v", portalCode, bindErr)
	}

	// A user without an address and without WhatsApp takes a seat when it gets a number.
	pending := models.User{TenantID: home.ID, Role: "user", Status: "active", ExternalID: "acct:pending"}
	insert(&pending)
	pendingURL := fmt.Sprintf("/users/%d", pending.ID)
	code, body, _ = send("PUT", pendingURL, `{"externalId":"6580009100"}`)
	want("number over the limit", 402, code, body, "SEAT_LIMIT_REACHED")
	if err := db.Model(&models.User{}).Where("id = ?", first.ID).Update("status", "inactive").Error; err != nil {
		t.Fatal(err)
	}
	code, body, _ = send("PUT", pendingURL, `{"externalId":"6580009100"}`)
	want("number with a free seat", 200, code, body, `"externalId":"6580009100@c.us"`)
	if err := db.Model(&models.User{}).Where("tenant_id = ? AND id <> ?", home.ID, first.ID).Update("status", "inactive").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&models.User{}).Where("id = ?", first.ID).Update("status", "active").Error; err != nil {
		t.Fatal(err)
	}

	// A move takes a seat in the other workspace and its default role.
	actor = &models.AdminUser{IsSuperAdmin: true}
	code, body, _ = send("PUT", url(first), fmt.Sprintf(`{"tenantId":%d}`, other.ID))
	want("move", 200, code, body, fmt.Sprintf(`"whatsappRoleId":%d`, foreign.ID))
	for i := range 2 {
		status := 200
		if i == 1 {
			status = 402
		}
		code, body, moved := create(fmt.Sprintf("658000555%d", i), "")
		want("seat to move", 200, code, body, "")
		code, body, _ = send("PUT", url(moved), fmt.Sprintf(`{"tenantId":%d}`, other.ID))
		want("move at the limit", status, code, body, "")
	}
	// A workspace without a default role gives none: a role of the old workspace never moves along.
	bare := models.Tenant{ExternalID: "bare", Code: "bare", IsActive: true}
	insert(&bare)
	code, body, _ = send("PUT", url(first), fmt.Sprintf(`{"tenantId":%d}`, bare.ID))
	want("move to a workspace without default role", 200, code, body, `"whatsappRoleId":null`)
	if err := db.Model(&other).Update("is_active", false).Error; err != nil {
		t.Fatal(err)
	}
	code, body, _ = send("POST", "/users", fmt.Sprintf(`{"tenantId":%d,"externalId":"6580007777","email":"late@example.test","password":"password"}`, other.ID))
	want("disabled workspace", 409, code, body, "disabled")
	code, body, _ = send("PUT", url(third), `{"tenantId":99}`)
	want("unknown workspace", http.StatusBadRequest, code, body, "")
}

func TestDeletingAWhatsAppRoleMySQL(t *testing.T) {
	db := openScopeTestDB(t)
	if err := db.AutoMigrate(&models.SeatInvitation{}, &models.User{}, &models.WhatsAppRole{}, &models.WhatsAppRolePermission{}, &models.WhatsAppRoleAction{}); err != nil {
		t.Fatal(err)
	}
	// The migrations have this key; the test schema is built without relationships.
	if err := db.Exec("ALTER TABLE users ADD CONSTRAINT fk_users_whats_app_role FOREIGN KEY (whats_app_role_id) REFERENCES whatsapp_roles (id)").Error; err != nil {
		t.Fatal(err)
	}
	insert := func(v any) {
		t.Helper()
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	role := func(tenantID uint, name string, isDefault bool) models.WhatsAppRole {
		r := models.WhatsAppRole{TenantID: tenantID, Name: name, IsDefault: isDefault}
		insert(&r)
		insert(&models.WhatsAppRolePermission{RoleID: r.ID, PagesJSON: "{}", OperationsJSON: "{}"})
		insert(&models.WhatsAppRoleAction{RoleID: r.ID, ActionID: 1})
		return r
	}
	basic, limited, foreign := role(1, "Basic", true), role(1, "Limited", false), role(2, "Limited", false)
	users := map[string]*models.User{
		"member":  {TenantID: 1, ExternalID: "1@c.us", Role: "user", Email: "m@example.test", WhatsAppRoleID: &limited.ID},
		"owner":   {TenantID: 1, ExternalID: "2@c.us", Role: "owner", Email: "o@example.test", WhatsAppRoleID: &limited.ID},
		"other":   {TenantID: 1, ExternalID: "3@c.us", Role: "user", Email: "b@example.test", WhatsAppRoleID: &basic.ID},
		"foreign": {TenantID: 2, ExternalID: "4@c.us", Role: "user", Email: "f@example.test", WhatsAppRoleID: &foreign.ID},
	}
	for _, u := range users {
		insert(u)
	}
	h := NewWhatsAppRoleHandler(services.NewWhatsAppRoleService(repositories.NewWhatsAppRoleRepository(db)), i18n.NewManager("en"))
	remove := func(tenantID, roleID uint) int {
		engine := gin.New()
		engine.Use(func(c *gin.Context) {
			c.Set(string(middleware.TenantContextKey), &models.Tenant{BaseModel: models.BaseModel{ID: tenantID}})
		})
		engine.DELETE("/roles/:roleId", h.DeleteRole)
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, httptest.NewRequest("DELETE", fmt.Sprintf("/roles/%d", roleID), nil))
		return w.Code
	}
	check := func(name string, want *uint, version uint) {
		t.Helper()
		var u models.User
		if err := db.First(&u, users[name].ID).Error; err != nil {
			t.Fatal(err)
		}
		if (want == nil) != (u.WhatsAppRoleID == nil) || (want != nil && *want != *u.WhatsAppRoleID) || u.CredentialVersion != version {
			t.Errorf("%s: role %v, version %d", name, u.WhatsAppRoleID, u.CredentialVersion)
		}
	}
	details := func(roleID uint) (n int64) {
		t.Helper()
		for _, model := range []any{&models.WhatsAppRoleAction{}, &models.WhatsAppRolePermission{}} {
			var count int64
			if err := db.Model(model).Where("role_id = ?", roleID).Count(&count).Error; err != nil {
				t.Fatal(err)
			}
			n += count
		}
		return n
	}

	// Refused deletions leave everything as it was.
	for name, tc := range map[string][3]uint{
		"default role":              {1, basic.ID, http.StatusConflict},
		"in use, no default role":   {2, foreign.ID, http.StatusConflict},
		"role of another workspace": {1, foreign.ID, http.StatusNotFound},
	} {
		if code := remove(tc[0], tc[1]); code != int(tc[2]) || details(tc[1]) != 2 {
			t.Errorf("%s: got %d, %d details", name, code, details(tc[1]))
		}
	}
	check("foreign", &foreign.ID, 0)
	check("other", &basic.ID, 0)

	if code := remove(1, limited.ID); code != http.StatusOK || details(limited.ID) != 0 {
		t.Fatalf("delete: got %d", code)
	}
	check("member", &basic.ID, 1)
	check("owner", nil, 1)
	check("other", &basic.ID, 0)

	// Without users the role can go, also without a default role.
	if err := db.Delete(users["foreign"]).Error; err != nil {
		t.Fatal(err)
	}
	if code := remove(2, foreign.ID); code != http.StatusOK {
		t.Fatalf("unused role: got %d", code)
	}
}

func TestDefaultWhatsAppRoleMySQL(t *testing.T) {
	db := openScopeTestDB(t)
	if err := db.AutoMigrate(&models.User{}, &models.WhatsAppRole{}, &models.WhatsAppRolePermission{}, &models.WhatsAppRoleAction{}); err != nil {
		t.Fatal(err)
	}
	h := NewWhatsAppRoleHandler(services.NewWhatsAppRoleService(repositories.NewWhatsAppRoleRepository(db)), i18n.NewManager("en"))
	engine := gin.New()
	engine.Use(func(c *gin.Context) {
		c.Set(string(middleware.TenantContextKey), &models.Tenant{BaseModel: models.BaseModel{ID: 1}})
	})
	engine.POST("/roles", h.CreateRole)
	engine.PUT("/roles/:roleId", h.UpdateRole)
	send := func(method, path, body string) (int, string) {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		engine.ServeHTTP(w, req)
		return w.Code, w.Body.String()
	}
	foreign := models.WhatsAppRole{TenantID: 2, Name: "Foreign", IsDefault: true}
	if err := db.Create(&foreign).Error; err != nil {
		t.Fatal(err)
	}
	// defaults returns the names of the default roles of both workspaces.
	defaults := func() string {
		t.Helper()
		var names []string
		if err := db.Model(&models.WhatsAppRole{}).Where("is_default").Order("tenant_id, id").Pluck("name", &names).Error; err != nil {
			t.Fatal(err)
		}
		return strings.Join(names, ",")
	}
	ids := map[string]uint{}
	create := func(name string, isDefault bool) {
		t.Helper()
		if code, body := send("POST", "/roles", fmt.Sprintf(`{"name":%q,"isDefault":%t}`, name, isDefault)); code >= 300 {
			t.Fatal(name, code, body)
		}
		var role models.WhatsAppRole
		if err := db.Where("tenant_id = 1 AND name = ?", name).Take(&role).Error; err != nil {
			t.Fatal(err)
		}
		ids[name] = role.ID
	}
	update := func(name, body, wantDefaults string, wantCode int) {
		t.Helper()
		code, answer := send("PUT", fmt.Sprintf("/roles/%d", ids[name]), body)
		if got := defaults(); code != wantCode || got != wantDefaults {
			t.Fatalf("%s %s: status %d, defaults %s, body %s", name, body, code, got, answer)
		}
	}

	create("Basic", true)
	create("Support", false)
	update("Basic", `{"isDefault":false,"name":"Renamed"}`, "Basic,Foreign", http.StatusConflict)
	update("Support", `{"isDefault":false}`, "Basic,Foreign", http.StatusOK)
	update("Basic", `{"isDefault":true,"description":"for new users"}`, "Basic,Foreign", http.StatusOK)
	update("Support", `{"isDefault":true}`, "Support,Foreign", http.StatusOK)
	create("Sales", true)
	if got := defaults(); got != "Sales,Foreign" {
		t.Fatal(got)
	}
	ids["Foreign"] = foreign.ID
	update("Foreign", `{"isDefault":false}`, "Sales,Foreign", http.StatusNotFound)

	// Two changes at once leave one default role.
	for round := 0; round < 5; round++ {
		var wg sync.WaitGroup
		for _, name := range []string{"Basic", "Support"} {
			wg.Add(1)
			go func() {
				defer wg.Done()
				if code, body := send("PUT", fmt.Sprintf("/roles/%d", ids[name]), `{"isDefault":true}`); code != http.StatusOK {
					t.Error(name, code, body)
				}
			}()
		}
		wg.Wait()
		if got := defaults(); got != "Basic,Foreign" && got != "Support,Foreign" {
			t.Fatal(got)
		}
	}
}

// A role that is deleted after the check is refused by the key of the users table.
func TestRoleDeletedWhileItIsGivenMySQL(t *testing.T) {
	db := openScopeTestDB(t)
	if err := db.AutoMigrate(&models.User{}, &models.WhatsAppRole{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("ALTER TABLE users ADD CONSTRAINT fk_users_whats_app_role FOREIGN KEY (whats_app_role_id) REFERENCES whatsapp_roles (id)").Error; err != nil {
		t.Fatal(err)
	}
	gone := uint(99)
	err := db.Create(&models.User{TenantID: 1, ExternalID: "1@c.us", WhatsAppRoleID: &gone}).Error
	if !repositories.IsMissingReference(err, "whats_app_role_id") || repositories.IsMissingReference(err, "tenant_id") {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	h := &AdminUsersHandler{translator: i18n.NewManager("en")}
	if h.userWriteSucceeded(c, err) || w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), errEditRoleNotFound.Error()) {
		t.Fatal(w.Code, w.Body)
	}
}
