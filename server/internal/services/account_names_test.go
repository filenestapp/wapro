package services

import (
	"context"
	"errors"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

func TestSignUpNamesFollowTheEmailAndLanguage(t *testing.T) {
	for locale, want := range map[string]string{
		"":      "ana's Workspace",
		"en-US": "ana's Workspace",
		"fr":    "ana's Workspace",
		"zh":    "ana 的工作空间",
		"zh_CN": "ana 的工作空间",
		"es":    "Espacio de trabajo de ana",
		"pt-BR": "Espaço de trabalho de ana",
	} {
		f := newAuthFixture(t, false)
		res, err := f.svc.RegisterSelfServe(context.Background(), SelfServeRegisterRequest{Email: "ana@wapro.test", Password: "password123", Locale: locale})
		if err != nil {
			t.Fatal(err)
		}
		if res.User.DisplayName != "ana" || res.Tenant.Name != want {
			t.Errorf("locale %q: got %q and %q, want %q", locale, res.User.DisplayName, res.Tenant.Name, want)
		}
	}
	for _, locale := range []string{"en", "zh", "es", "pt"} {
		if name := generatedWorkspaceName(strings.Repeat("名", maxNameLength), locale); utf8.RuneCountInString(name) != maxNameLength {
			t.Errorf("%s: generated name has %d characters", locale, utf8.RuneCountInString(name))
		}
	}
}

func TestGoogleSignUpNames(t *testing.T) {
	f := newAuthFixture(t, true)
	f.svc.SetGoogleAuth(&fakeGoogleVerifier{identities: map[string]*GoogleIdentity{
		"tok": {Subject: "g-names", Email: "names@gmail.com", Name: "李雷", Locale: "zh-CN"},
	}}, nil)
	res, err := f.svc.SignInWithGoogle(context.Background(), GoogleSignInRequest{IDToken: "tok"})
	if err != nil {
		t.Fatal(err)
	}
	if res.User.DisplayName != "李雷" || res.Tenant.Name != "李雷 的工作空间" {
		t.Fatalf("got %q and %q", res.User.DisplayName, res.Tenant.Name)
	}
}

func TestUpdateOwnerProfile(t *testing.T) {
	ctx := context.Background()
	f := newAuthFixture(t, false)
	res, err := f.svc.RegisterSelfServe(ctx, SelfServeRegisterRequest{Email: "ana@wapro.test", Password: "password123"})
	if err != nil {
		t.Fatal(err)
	}
	text := func(s string) *string { return &s }
	for _, tc := range []struct {
		name string
		user *models.User
		req  UpdateProfileRequest
		want error
	}{
		{"seat", &models.User{BaseModel: models.BaseModel{ID: 9}, TenantID: res.Tenant.ID, Role: "user"}, UpdateProfileRequest{DisplayName: text("x")}, ErrOwnerRequired},
		{"role without account", &models.User{BaseModel: models.BaseModel{ID: 9}, TenantID: res.Tenant.ID, Role: "owner"}, UpdateProfileRequest{DisplayName: text("x")}, ErrOwnerRequired},
		{"nothing to change", res.User, UpdateProfileRequest{}, ErrNameRequired},
		{"blank", res.User, UpdateProfileRequest{DisplayName: text("Ana"), WorkspaceName: text("  ")}, ErrNameRequired},
		{"long", res.User, UpdateProfileRequest{WorkspaceName: text(strings.Repeat("名", 256))}, ErrNameTooLong},
	} {
		if _, _, err := f.svc.UpdateOwnerProfile(ctx, tc.user, tc.req); !errors.Is(err, tc.want) {
			t.Errorf("%s: got %v, want %v", tc.name, err, tc.want)
		}
	}
	owner, tenant, err := f.svc.UpdateOwnerProfile(ctx, res.User, UpdateProfileRequest{DisplayName: text(" Ana Silva ")})
	if err != nil || owner.DisplayName != "Ana Silva" || tenant.Name != "ana's Workspace" {
		t.Fatalf("display name only: %v %v %v", owner, tenant, err)
	}
	owner, tenant, err = f.svc.UpdateOwnerProfile(ctx, res.User, UpdateProfileRequest{WorkspaceName: text(strings.Repeat("名", 255))})
	if err != nil || owner.DisplayName != "Ana Silva" || utf8.RuneCountInString(tenant.Name) != 255 {
		t.Fatalf("workspace name only: %v %v %v", owner, tenant, err)
	}
}

func TestWhatsAppNameDoesNotReplaceTheOwnersName(t *testing.T) {
	whatsApp, phone := "WhatsApp name", "6580001111"
	patch := repositories.WhatsAppProfileUpdate{DisplayName: &whatsApp, Phone: &phone}
	for _, tc := range []struct{ user, want string }{{"owner:Ana", "Ana"}, {"owner:", whatsApp}, {"user:Ana", whatsApp}} {
		role, name, _ := strings.Cut(tc.user, ":")
		user := &models.User{Role: role, Email: "ana@wapro.test", DisplayName: name}
		patch.ApplyTo(user)
		if user.DisplayName != tc.want || user.Phone != phone {
			t.Errorf("%s: got %q %q", tc.user, user.DisplayName, user.Phone)
		}
	}
}

func TestUpdateOwnerNamesMySQL(t *testing.T) {
	f := newSignupFixture(t)
	ctx := mailboxTestContext(t)
	const email = "names@example.test"
	res, err := f.RegisterSelfServe(ctx, SelfServeRegisterRequest{Email: email, Password: "password123", Code: f.registerCode(t, email), Locale: "zh"})
	if err != nil {
		t.Fatal(err)
	}
	display, workspace := "李雷", "上海贸易"
	if _, _, err := f.UpdateOwnerProfile(ctx, res.User, UpdateProfileRequest{DisplayName: &display, WorkspaceName: &workspace}); err != nil {
		t.Fatal(err)
	}
	// The same names again change no row and still succeed.
	owner, tenant, err := f.UpdateOwnerProfile(ctx, res.User, UpdateProfileRequest{DisplayName: &display, WorkspaceName: &workspace})
	if err != nil || owner.DisplayName != display || tenant.Name != workspace {
		t.Fatalf("got %v %v %v", owner, tenant, err)
	}
	var user models.User
	var stored models.Tenant
	var admin models.AdminUser
	for _, q := range []error{
		f.db.First(&user, res.User.ID).Error,
		f.db.First(&stored, res.Tenant.ID).Error,
		f.db.Where("tenant_id = ?", res.Tenant.ID).First(&admin).Error,
	} {
		if q != nil {
			t.Fatal(q)
		}
	}
	if user.DisplayName != display || stored.Name != workspace || admin.DisplayName != display {
		t.Fatalf("stored %q %q %q", user.DisplayName, stored.Name, admin.DisplayName)
	}
	bound, err := f.BindAuthenticatedWhatsAppAccount(ctx, &user, BindWhatsAppRequest{ExternalID: "6580001111@c.us", DisplayName: "WhatsApp name", Phone: "6580001111"})
	if err != nil || bound.User.DisplayName != display || bound.User.Phone != "6580001111" {
		t.Fatalf("bind replaced the owner's name: %v %v", bound, err)
	}
	// A session from before a password reset, or an owner who lost the role, writes nothing.
	stale := user
	stale.CredentialVersion++
	other := "Other"
	if _, _, err := f.UpdateOwnerProfile(ctx, &stale, UpdateProfileRequest{DisplayName: &other}); !errors.Is(err, ErrOwnerRequired) {
		t.Fatalf("stale session: %v", err)
	}
}
