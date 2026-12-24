package admin

import (
	"context"
	"encoding/json"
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

func (p seatPlan) GetSubscriptionSnapshot(_ context.Context, tenantID uint) (*services.SubscriptionSnapshot, error) {
	return &services.SubscriptionSnapshot{TenantID: tenantID, SeatLimit: p.seats}, nil
}

func TestAdminUserSeatsAndRolesMySQL(t *testing.T) {
	db := openScopeTestDB(t)
	if err := db.AutoMigrate(&models.User{}, &models.Tenant{}, &models.WhatsAppRole{}, &models.AccountEmailBudget{}, &models.EmailVerificationCode{}); err != nil {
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
	insert(&models.User{TenantID: home.ID, Role: "owner", Status: "active", Email: "owner@example.test", ExternalID: "acct:home"})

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
	if err := db.Model(&other).Update("is_active", false).Error; err != nil {
		t.Fatal(err)
	}
	code, body, _ = send("POST", "/users", fmt.Sprintf(`{"tenantId":%d,"externalId":"6580007777","email":"late@example.test","password":"password"}`, other.ID))
	want("disabled workspace", 409, code, body, "disabled")
	code, body, _ = send("PUT", url(third), `{"tenantId":99}`)
	want("unknown workspace", http.StatusBadRequest, code, body, "")
}
