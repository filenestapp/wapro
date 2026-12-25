package services

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// Exercise InnoDB locking only when explicitly given a disposable MySQL
// server's Unix socket. Never read application configuration or use TCP.
func newSeatDatabase(t *testing.T) *gorm.DB {
	t.Helper()
	return newSeatDatabaseWithDefault(t, false)
}

func newSeatDatabaseWithDefault(t *testing.T, readCommitted bool) *gorm.DB {
	t.Helper()
	socket := os.Getenv("WAPRO_TEST_MYSQL_SOCKET")
	if socket == "" {
		t.Skip("set WAPRO_TEST_MYSQL_SOCKET to a disposable MySQL socket")
	}
	info, err := os.Stat(socket)
	if err != nil || info.Mode()&os.ModeSocket == 0 {
		t.Fatal("expected a Unix socket")
	}
	connect := func(schema string) *gorm.DB {
		dsn := "root@unix(" + socket + ")/" + schema + "?parseTime=true"
		if readCommitted {
			dsn += "&transaction_isolation=%27READ-COMMITTED%27"
		}
		db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: logger.Discard, IgnoreRelationshipsWhenMigrating: true})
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
	admin := connect("")
	schema := "seat_test_" + uuid.NewString()
	if err := admin.Exec("CREATE DATABASE `" + schema + "`").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := admin.Exec("DROP DATABASE `" + schema + "`").Error; err != nil {
			t.Error(err)
		}
	})
	db := connect(schema)
	if err := db.AutoMigrate(&models.SeatInvitation{}, &models.Tenant{}, &models.User{}, &models.WhatsAppRole{}); err != nil {
		t.Fatal(err)
	}
	return db
}

func TestVerifiedSeatConcurrentBindsMySQL(t *testing.T) {
	t.Run("default", func(t *testing.T) { testConcurrentBinds(t, newSeatDatabase(t)) })
	t.Run("read committed", func(t *testing.T) {
		db := newSeatDatabaseWithDefault(t, true)
		var isolation string
		if err := db.Raw("SELECT @@transaction_isolation").Scan(&isolation).Error; err != nil || isolation != "READ-COMMITTED" {
			t.Fatalf("session default %q: %v", isolation, err)
		}
		testConcurrentBinds(t, db)
	})
}

func testConcurrentBinds(t *testing.T, db *gorm.DB) {
	tenant := models.Tenant{Code: "test", IsActive: true}
	if err := db.Create(&tenant).Error; err != nil {
		t.Fatal(err)
	}
	owner := models.User{TenantID: tenant.ID, Role: "owner", Status: "active", Email: "owner@example.test", ExternalID: "acct:test"}
	if err := db.Create(&owner).Error; err != nil {
		t.Fatal(err)
	}
	users := repositories.NewUserRepository(db)
	auth := NewAuthService(users, repositories.NewTenantRepository(db), &authTestRoleRepo{}, uuid.NewString(), 0, 0, 0)
	auth.SetIdentityRepository(repositories.NewAuthIdentityRepository(db))
	auth.SetRequireVerifiedEmail(true)
	auth.SetBillingService(WithVerifiedEmailEntitlements(seatTestPlan{}, auth))
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	race := func(callerID uint, a, b string, wantLimit int) {
		t.Helper()
		caller, err := users.FindByID(ctx, callerID)
		if err != nil {
			t.Fatal(err)
		}
		start := make(chan struct{})
		results := make(chan error, 2)
		for _, id := range []string{a, b} {
			go func(external string) {
				<-start
				_, err := auth.BindAuthenticatedWhatsAppAccount(ctx, caller, BindWhatsAppRequest{ExternalID: external, ConfirmNewSeat: true})
				results <- err
			}(id)
		}
		close(start)
		refused := 0
		for i := 0; i < 2; i++ {
			err := <-results
			if errors.Is(err, ErrSeatLimitReached) {
				refused++
			} else if err != nil {
				t.Error(err)
			}
		}
		if refused != wantLimit {
			t.Fatalf("got %d refusals, want %d", refused, wantLimit)
		}
	}
	// An unverified placeholder can claim only one of the two numbers.
	race(owner.ID, "1000@c.us", "2000@c.us", 1)
	if err := db.Model(&owner).UpdateColumn("email_verified", true).Error; err != nil {
		t.Fatal(err)
	}
	// Same-number retries are idempotent. Distinct binds compete for the last paid seat.
	race(owner.ID, "3000@c.us", "3000@c.us", 0)
	race(owner.ID, "4000@c.us", "5000@c.us", 1)
	if count, err := users.CountBoundWhatsAppSeatsByTenant(ctx, tenant.ID); err != nil || count != 3 {
		t.Fatalf("got %d seats, %v", count, err)
	}
	// Two first binds on a verified account can both succeed within the
	// allowance. The second must use the identity that won the first claim.
	paid := models.Tenant{Code: "paid", ExternalID: "paid", IsActive: true}
	if err := db.Create(&paid).Error; err != nil {
		t.Fatal(err)
	}
	first := models.User{TenantID: paid.ID, Role: "owner", Status: "active", Email: "paid@example.test", EmailVerified: true, ExternalID: "acct:paid"}
	if err := db.Create(&first).Error; err != nil {
		t.Fatal(err)
	}
	race(first.ID, "6000@c.us", "7000@c.us", 0)
	if count, err := users.CountBoundWhatsAppSeatsByTenant(ctx, paid.ID); err != nil || count != 2 {
		t.Fatalf("paid first claims: got %d seats, %v", count, err)
	}
	if err := db.Model(&paid).UpdateColumn("is_active", false).Error; err != nil {
		t.Fatal(err)
	}
	err := users.WithWhatsAppSeatLock(ctx, &first, func(repositories.UserRepository, *models.User, bool) error {
		t.Error("allocation callback ran for an inactive workspace")
		return nil
	})
	if !errors.Is(err, repositories.ErrSeatTenantInactive) {
		t.Fatalf("deactivated mid-bind: %v", err)
	}
}

type seatTestPlan struct{ BillingService }

func (b seatTestPlan) GetUserSubscriptionSnapshot(ctx context.Context, user *models.User) (*SubscriptionSnapshot, error) {
	return b.GetSubscriptionSnapshot(ctx, user.TenantID)
}

func (seatTestPlan) GetSubscriptionSnapshot(_ context.Context, tenantID uint) (*SubscriptionSnapshot, error) {
	// Deliberately stale usage. The allocating transaction must count for itself.
	return &SubscriptionSnapshot{TenantID: tenantID, PlanCode: PlanCodeBusiness, EffectivePlanCode: PlanCodeBusiness, SeatLimit: 3}, nil
}

func TestFurtherSeatIsConfirmedFirstMySQL(t *testing.T) {
	db := newSeatDatabase(t)
	ctx := context.Background()
	tenant := models.Tenant{Code: "ask", ExternalID: "ask", IsActive: true}
	if err := db.Create(&tenant).Error; err != nil {
		t.Fatal(err)
	}
	owner := models.User{TenantID: tenant.ID, Role: "owner", Status: "active", Email: "ask@example.test", ExternalID: "7000@c.us", DisplayName: "Owner"}
	if err := db.Create(&owner).Error; err != nil {
		t.Fatal(err)
	}
	auth := NewAuthService(repositories.NewUserRepository(db), repositories.NewTenantRepository(db), &authTestRoleRepo{}, uuid.NewString(), 0, 0, 0)
	auth.SetBillingService(seatTestPlan{})
	users := func() []models.User {
		t.Helper()
		var all []models.User
		if err := db.Order("id").Find(&all).Error; err != nil {
			t.Fatal(err)
		}
		return all
	}
	// The bodies as a client sends them.
	bind := func(body string) error {
		t.Helper()
		var req BindWhatsAppRequest
		if err := json.Unmarshal([]byte(body), &req); err != nil {
			t.Fatal(err)
		}
		_, err := auth.BindAuthenticatedWhatsAppAccount(ctx, &owner, req)
		return err
	}

	before := users()
	for _, body := range []string{
		`{"externalId":"7001@c.us","displayName":"Changed"}`,
		`{"externalId":"7001@c.us","displayName":"Changed","confirmNewSeat":false}`,
	} {
		var question *SeatConfirmationError
		if err := bind(body); !errors.As(err, &question) || question.SeatsUsed != 1 || question.SeatLimit == nil || *question.SeatLimit != 3 {
			t.Fatalf("%s: got %v", body, err)
		}
		if after := users(); !reflect.DeepEqual(after, before) {
			t.Fatalf("%s changed the seats: %+v", body, after)
		}
	}
	// The same number, sent again without an answer, takes one seat. Later it is known.
	for _, body := range []string{
		`{"externalId":"7001@c.us","confirmNewSeat":true}`,
		`{"externalId":"7001@c.us","confirmNewSeat":true}`,
		`{"externalId":"7001@c.us"}`,
	} {
		if err := bind(body); err != nil {
			t.Fatalf("%s: %v", body, err)
		}
		if got := len(users()); got != 2 {
			t.Fatalf("%s: got %d users", body, got)
		}
	}
}

func TestNewSeatGetsTheDefaultRoleMySQL(t *testing.T) {
	db := newSeatDatabase(t)
	insert := func(v any) {
		t.Helper()
		if err := db.Create(v).Error; err != nil {
			t.Fatal(err)
		}
	}
	ctx := context.Background()
	tenant := models.Tenant{Code: "roles", ExternalID: "roles", IsActive: true}
	insert(&tenant)
	role := models.WhatsAppRole{TenantID: tenant.ID, Name: "Sales", IsDefault: true}
	insert(&role)
	owner := models.User{TenantID: tenant.ID, Role: "owner", Status: "active", Email: "roles@example.test", ExternalID: "acct:roles"}
	insert(&owner)
	auth := NewAuthService(repositories.NewUserRepository(db), repositories.NewTenantRepository(db), repositories.NewWhatsAppRoleRepository(db), uuid.NewString(), 0, 0, 0)
	roleOf := func(id uint) uint {
		t.Helper()
		var u models.User
		if err := db.First(&u, id).Error; err != nil {
			t.Fatal(err)
		}
		if u.WhatsAppRoleID == nil {
			return 0
		}
		return *u.WhatsAppRoleID
	}
	for i, id := range []string{"8000@c.us", "8001@c.us"} {
		res, err := auth.BindWhatsAppAccount(ctx, owner.ID, BindWhatsAppRequest{ExternalID: id, ConfirmNewSeat: true})
		if err != nil {
			t.Fatal(err)
		}
		// The first number belongs to the owner's own account, which keeps all rights.
		if got, want := roleOf(res.User.ID), []uint{0, role.ID}[i]; got != want {
			t.Fatalf("%s: got role %d, want %d", id, got, want)
		}
	}
}
