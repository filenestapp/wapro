package services

import (
	"context"
	"errors"
	"os"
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
func TestVerifiedSeatConcurrentBindsMySQL(t *testing.T) {
	socket := os.Getenv("WAPRO_TEST_MYSQL_SOCKET")
	if socket == "" {
		t.Skip("set WAPRO_TEST_MYSQL_SOCKET to a disposable MySQL socket")
	}
	info, err := os.Stat(socket)
	if err != nil || info.Mode()&os.ModeSocket == 0 {
		t.Fatal("expected a Unix socket")
	}
	connect := func(schema string) *gorm.DB {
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
	if err := db.AutoMigrate(&models.Tenant{}, &models.User{}); err != nil {
		t.Fatal(err)
	}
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
		start := make(chan struct{})
		results := make(chan error, 2)
		for _, id := range []string{a, b} {
			go func(external string) {
				<-start
				_, err := auth.BindWhatsAppAccount(ctx, callerID, BindWhatsAppRequest{ExternalID: external})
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
	_, err = auth.allocateWhatsAppSeat(ctx, &first, "8000@c.us", repositories.WhatsAppProfileUpdate{})
	if !errors.Is(err, ErrTenantInactive) {
		t.Fatalf("deactivated mid-bind: %v", err)
	}
}

type seatTestPlan struct{ BillingService }

func (seatTestPlan) GetSubscriptionSnapshot(_ context.Context, tenantID uint) (*SubscriptionSnapshot, error) {
	// Deliberately stale usage. The allocating transaction must count for itself.
	return &SubscriptionSnapshot{TenantID: tenantID, PlanCode: PlanCodeBusiness, EffectivePlanCode: PlanCodeBusiness, SeatLimit: 3}, nil
}
