package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// MySQL treats "rene" and "rené" as equal. Login must still tell the two addresses apart, also
// when both belong to accounts with the same password, and keep ignoring letter case.
func TestLoginMatchesTheExactAddressMySQL(t *testing.T) {
	const (
		accented = "rené@login.example.test"
		plain    = "rene@login.example.test"
		password = "example-passphrase"
	)
	f := newChangeFixture(t)
	ctx := context.Background()
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	users := NewAuthService(repositories.NewUserRepository(f.db), repositories.NewTenantRepository(f.db), &authTestRoleRepo{}, uuid.NewString(), time.Hour, time.Hour, time.Minute)
	users.SetIdentityRepository(f.identityRepo)
	admins := repositories.NewAdminUserRepository(f.db)
	portal := NewAdminAuthService(admins, repositories.NewAdminRoleRepository(f.db), repositories.NewAdminSessionRepository(f.db), repositories.NewTenantRepository(f.db), repositories.NewAdminAPIKeyRepository(f.db))

	addUser := func(email string) uint {
		t.Helper()
		user := &models.User{Email: email, Password: string(hash), TenantID: f.workspace.ID, ExternalID: uuid.NewString(), Role: "member", Status: "active"}
		if err := f.db.Create(user).Error; err != nil {
			t.Fatal(err)
		}
		return user.ID
	}
	addAdmin := func(username, email string) uint {
		t.Helper()
		admin := &models.AdminUser{Username: username, Email: email, PasswordHash: string(hash), TenantID: &f.workspace.ID, Role: "admin", IsActive: true}
		if err := f.db.Create(admin).Error; err != nil {
			t.Fatal(err)
		}
		return admin.ID
	}
	// A wanted ID of 0 means that login is refused.
	expectUser := func(email string, want uint) {
		t.Helper()
		res, err := users.LoginWithEmail(ctx, email, password)
		if want == 0 {
			if !errors.Is(err, ErrInvalidCredentials) {
				t.Errorf("login as %q: %v, want refused", email, err)
			}
			return
		}
		if err != nil || res.User.ID != want {
			t.Errorf("login as %q: %+v, %v, want user %d", email, res, err, want)
		}
	}
	expectAdmin := func(name string, want uint) {
		t.Helper()
		res, err := portal.Login(ctx, LoginRequest{Username: name, Password: password}, "", "test")
		if want == 0 {
			if !errors.Is(err, ErrInvalidCredentials) {
				t.Errorf("admin login as %q: %v, want refused", name, err)
			}
			return
		}
		if err != nil || res.User.ID != want || res.User.TenantCode != f.workspace.Code {
			t.Errorf("admin login as %q: %+v, %v, want admin %d", name, res, err, want)
		}
	}

	first := addUser("René@Login.example.test")
	var equal int64
	if err := f.db.Model(&models.User{}).Where("email = ?", plain).Count(&equal).Error; err != nil || equal != 1 {
		t.Fatalf("the database does not treat the addresses as equal: %d, %v", equal, err)
	}
	expectUser(accented, first)
	expectUser(" RENÉ@login.example.test ", first)
	expectUser(plain, 0)
	expectUser(" ", 0)
	// The older account comes first in the table and must not hide the newer one.
	second := addUser(plain)
	expectUser(plain, second)
	expectUser(accented, first)
	// Signup still reserves every spelling.
	if taken, err := users.registrationBlocked(ctx, "rène@login.example.test"); err != nil || !taken {
		t.Errorf("reservation = %t, %v", taken, err)
	}

	// Portal: by email, by username, and a username that only looks equal to another admin's email.
	byEmail := addAdmin("Portal-One", accented)
	expectAdmin(accented, byEmail)
	expectAdmin("RENÉ@login.example.test", byEmail)
	expectAdmin(plain, 0)
	expectAdmin("portal-one", byEmail)
	expectAdmin("portál-one", 0)
	byUsername := addAdmin(plain, "portal-two@login.example.test")
	expectAdmin(plain, byUsername)
	expectAdmin(accented, byEmail)
	expectAdmin(" RENÉ@login.example.test ", byEmail)
	expectAdmin(" ", 0)

	// A blank address or name never finds the rows that have none.
	addUser("")
	for _, blank := range []string{"", " "} {
		if user, err := repositories.NewUserRepository(f.db).FindForLogin(ctx, blank); !errors.Is(err, gorm.ErrRecordNotFound) {
			t.Errorf("blank address found %+v, %v", user, err)
		}
	}

	// Of two accounts with the same address the oldest active one signs in.
	third := addUser("RENE@login.example.test")
	expectUser(plain, second)
	if err := f.db.Model(&models.User{}).Where("id = ?", second).Update("status", "inactive").Error; err != nil {
		t.Fatal(err)
	}
	expectUser(plain, third)
	// Without an active account the inactive one answers (contract §4.1 item 3).
	if err := f.db.Model(&models.User{}).Where("id = ?", third).Update("status", "inactive").Error; err != nil {
		t.Fatal(err)
	}
	for _, try := range []struct {
		email, password string
		want            error
	}{
		{" Rene@login.example.test ", password, ErrSeatDisabled},
		{plain, "wrong-passphrase", ErrInvalidCredentials},
		{"rène@login.example.test", password, ErrInvalidCredentials},
		{"nobody@login.example.test", password, ErrInvalidCredentials},
	} {
		if res, err := users.LoginWithEmail(ctx, try.email, try.password); res != nil || !errors.Is(err, try.want) {
			t.Errorf("inactive login as %q: %+v, %v, want %v", try.email, res, err, try.want)
		}
	}
	if err := f.db.Model(&models.User{}).Where("id = ?", third).Updates(map[string]any{"status": "pending"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&models.User{}).Where("id = ?", second).Update("password", "").Error; err != nil {
		t.Fatal(err)
	}
	expectUser(plain, 0)
	if err := f.db.Model(&models.User{}).Where("id = ?", second).Update("status", "active").Error; err != nil {
		t.Fatal(err)
	}
	expectUser(plain, 0)
	if err := f.db.Model(&models.AdminUser{}).Where("id = ?", byEmail).Update("is_active", false).Error; err != nil {
		t.Fatal(err)
	}
	expectAdmin(accented, 0)
	// The workspace code has to belong to the admin, and an account without a password cannot sign in.
	for code, want := range map[string]error{f.workspace.Code: nil, "no-such-workspace": ErrInvalidCredentials} {
		if _, err := portal.Login(ctx, LoginRequest{Username: "portal-two@login.example.test", Password: password, TenantCode: code}, "", "test"); !errors.Is(err, want) {
			t.Errorf("admin login with workspace %q: %v, want %v", code, err, want)
		}
	}
	if err := f.db.Model(&models.AdminUser{}).Where("id = ?", byEmail).Updates(map[string]any{"is_active": true, "password_hash": ""}).Error; err != nil {
		t.Fatal(err)
	}
	expectAdmin(accented, 0)

	// A failed lookup is not a wrong password.
	// Without the column only the second lookup, by email address, fails.
	expectAdmin("portal-two@login.example.test", byUsername)
	if err := f.db.Exec("ALTER TABLE admin_users RENAME COLUMN email TO former_email").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := portal.Login(ctx, LoginRequest{Username: "portal-two@login.example.test", Password: password}, "", "test"); err == nil || errors.Is(err, ErrInvalidCredentials) {
		t.Errorf("failed admin lookup: %v", err)
	}
}
