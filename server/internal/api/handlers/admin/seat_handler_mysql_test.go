package admin

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/i18n"
	"github.com/wa-plus/wa-plus-extension/server/internal/middleware"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services"
)

func TestSeatsMySQL(t *testing.T) {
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
	role := models.WhatsAppRole{TenantID: home.ID, Name: "Sales"}
	insert(&role)
	seat := func(tenant models.Tenant, externalID, role, email, status string) *models.User {
		u := &models.User{TenantID: tenant.ID, ExternalID: externalID, Role: role, Email: email, Status: status}
		insert(u)
		return u
	}
	// The owner comes last on purpose: the owner still keeps the plan first.
	first := seat(home, "6580001111@c.us", "user", "", "active")
	off := seat(home, "6580002222@c.us", "user", "", "inactive")
	second := seat(home, "6580003333@c.us", "user", "second@example.test", "active")
	waiting := seat(home, "acct:waiting", "user", "waiting@example.test", "active")
	owner := seat(home, "6580004444@c.us", "owner", "owner@example.test", "active")
	stranger := seat(other, "6580005555@c.us", "user", "", "active")

	users := repositories.NewUserRepository(db)
	auth := services.NewAuthService(users, repositories.NewTenantRepository(db), nil, "secret", 0, 0, 0)
	auth.SetBillingService(seatPlan{seats: 2})
	h := NewAdminUsersHandler(db, i18n.NewManager("en"))
	h.authorizeWrite = func(*gorm.DB, repositories.AdminWriteCredential) error { return nil }
	h.SetSeatPolicy(auth.SeatPolicy)
	engine := gin.New()
	engine.Use(func(c *gin.Context) {
		c.Set(string(middleware.AdminUserContextKey), &models.AdminUser{TenantID: &home.ID})
	})
	engine.GET("/seats", h.ListSeats)
	engine.PATCH("/seats/:id", h.UpdateSeat)
	send := func(method, url, body string, want int, contains string, data any) {
		t.Helper()
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, httptest.NewRequest(method, url, strings.NewReader(body)))
		if w.Code != want || !strings.Contains(w.Body.String(), contains) {
			t.Fatalf("%s %s %s: got %d %s, want %d with %q", method, url, body, w.Code, w.Body, want, contains)
		}
		if data != nil {
			if err := json.Unmarshal(w.Body.Bytes(), &struct{ Data any }{data}); err != nil {
				t.Fatal(err)
			}
		}
	}
	patch := func(u *models.User, body string, want int, contains string) {
		t.Helper()
		send("PATCH", fmt.Sprintf("/seats/%d", u.ID), body, want, contains, nil)
	}
	// list also checks that SQL and the list agree on who keeps the plan.
	list := func(used int, want string) {
		t.Helper()
		var got seatListResponse
		send("GET", "/seats", "", http.StatusOK, "", &got)
		var order []string
		for _, s := range got.Seats {
			mark := ""
			if s.OverLimit != nil && *s.OverLimit {
				mark = "!"
			}
			order = append(order, fmt.Sprint(s.ID, mark))
			if s.UsesSeat {
				before, err := users.CountSeatsBefore(t.Context(), &models.User{BaseModel: models.BaseModel{ID: s.ID}, TenantID: home.ID, Role: map[bool]string{true: "owner", false: "user"}[s.IsOwner], Email: s.Email})
				if err != nil || (before >= 2) != (mark == "!") {
					t.Fatalf("seat %d: %d seats before it, %v, over limit %q", s.ID, before, err, mark)
				}
			}
		}
		if got.SeatLimit != 2 || got.SeatsUsed != used || strings.Join(order, " ") != want {
			t.Fatalf("got %d of %d, %v; want %d, %s", got.SeatsUsed, got.SeatLimit, order, used, want)
		}
	}

	all := fmt.Sprintf("%d %d %d %%s %d", owner.ID, first.ID, off.ID, waiting.ID)
	list(3, fmt.Sprintf(all, fmt.Sprintf("%d!", second.ID)))
	send("GET", "/seats", "", http.StatusOK, `"externalId":""`, nil)
	send("GET", fmt.Sprintf("/seats?tenantId=%d", other.ID), "", http.StatusForbidden, "", nil)

	// Nobody can take a seat while too many are in use, and a freed one goes to the next in order.
	patch(off, `{"status":"active"}`, http.StatusPaymentRequired, "SEAT_LIMIT_REACHED")
	patch(first, `{"status":"inactive"}`, http.StatusOK, `"usesSeat":false`)
	list(2, fmt.Sprintf(all, fmt.Sprint(second.ID)))
	var stored models.User
	if err := db.First(&stored, first.ID).Error; err != nil || stored.CredentialVersion == first.CredentialVersion {
		t.Fatalf("a deactivated seat keeps its tokens: %+v %v", stored, err)
	}

	patch(second, fmt.Sprintf(`{"displayName":"Mei","whatsappRoleId":%d}`, role.ID), http.StatusOK, `"displayName":"Mei"`)
	patch(second, `{"whatsappRoleId":999}`, http.StatusBadRequest, "")
	patch(second, `{"status":"pending"}`, http.StatusBadRequest, "")
	patch(second, `{"displayName":"`+strings.Repeat("x", 256)+`"}`, http.StatusBadRequest, "")
	// Only the three fields can change here.
	patch(second, `{"email":"new@example.test","role":"owner"}`, http.StatusOK, `"email":"second@example.test"`)
	patch(owner, `{"status":"inactive"}`, http.StatusConflict, "")
	patch(owner, fmt.Sprintf(`{"whatsappRoleId":%d}`, role.ID), http.StatusConflict, "")
	patch(owner, `{"displayName":"Boss"}`, http.StatusOK, `"isOwner":true`)
	send("PATCH", fmt.Sprintf("/seats/%d", stranger.ID), `{"displayName":"x"}`, http.StatusNotFound, "", nil)
}
