package services

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"testing"
	"time"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func assertRoleUnavailable(t *testing.T, p *ExtensionPermissionSet) {
	t.Helper()
	if p == nil || !p.RoleUnavailable {
		t.Fatalf("missing temporary restriction: %+v", p)
	}
	for _, pair := range [][2]map[string]bool{{p.Pages, defaultExtensionPages()}, {p.Operations, defaultExtensionOperations()}} {
		for key := range pair[1] {
			if _, ok := pair[0][key]; !ok {
				t.Errorf("missing explicit denial for %q", key)
			}
		}
		for key, v := range pair[0] {
			if v {
				t.Errorf("unexpected grant %q", key)
			}
		}
	}
}

func TestTrialPermissionsRoleAvailability(t *testing.T) {
	ctx := context.Background()
	f := newTrialFixture(t)
	id := uint(22)
	member := &models.User{BaseModel: models.BaseModel{ID: 91}, TenantID: 42, Status: "active", WhatsAppRoleID: &id}
	tenant := &models.Tenant{BaseModel: models.BaseModel{ID: 42}}
	repo := &trialRoleRepo{}
	auth := newTrialAuth(t, f.svc, member, repo)
	for _, plan := range []string{PlanCodeFree, PlanCodePro, PlanCodeBusiness} {
		f.seed(42, plan, "active", nil, timePtr(f.now.Add(48*time.Hour)))
		for _, member.Role = range []string{"owner", "user"} {
			repo.perm = &models.WhatsAppRolePermission{RoleID: id, PagesJSON: `{"contacts":false}`, OperationsJSON: `{"bulk-message:send":false}`}
			repo.err = nil
			before, err := auth.PermissionsForUser(ctx, member.ID)
			if err != nil || before.RoleUnavailable || before.Pages["contacts"] || before.Operations["bulk-message:send"] || !before.Pages["dashboard"] {
				t.Fatalf("invalid baseline %+v, %v", before, err)
			}
			repo.err = errors.New("record not found") // Only the typed absence signal is definitive.
			result, err := auth.buildSelfServeAuthResult(ctx, member, tenant)
			if err != nil || result.Token == "" || result.Subscription == nil || !result.Subscription.Pages["contacts"] {
				t.Fatalf("auth or subscription changed during outage: %v", err)
			}
			assertRoleUnavailable(t, result.Permissions)
			repo.err = nil
			repo.perm.OperationsJSON = `{"translate":null}`
			p, err := auth.PermissionsForUser(ctx, member.ID)
			if err != nil {
				t.Fatal(err)
			}
			assertRoleUnavailable(t, p)
			repo.perm.OperationsJSON = `{"bulk-message:send":false}`
			after, err := auth.PermissionsForUser(ctx, member.ID)
			if err != nil || !reflect.DeepEqual(before, after) {
				t.Fatalf("recovery changed grants %+v %v", after, err)
			}
		}
	}
	repo.perm = nil
	repo.err = fmt.Errorf("lookup: %w", gorm.ErrRecordNotFound)
	if p := auth.rolePermissions(ctx, member); p.RoleUnavailable || !p.Pages["contacts"] {
		t.Fatal("confirmed missing row lost defaults")
	}
	repo.err = nil
	assertRoleUnavailable(t, auth.rolePermissions(ctx, member))
	auth.roleRepo = nil
	assertRoleUnavailable(t, auth.rolePermissions(ctx, member))
	auth.billingService = failingSnapshotBilling{}
	p, _ := auth.permissionsAndSubscription(ctx, member)
	assertRoleUnavailable(t, p)
	member.WhatsAppRoleID = nil
	p, _ = auth.permissionsAndSubscription(ctx, member)
	if p.RoleUnavailable || !p.Pages["contacts"] {
		t.Fatal("unassigned member changed")
	}
	member.TenantID = 0
	member.WhatsAppRoleID = &id
	p, _ = auth.permissionsAndSubscription(ctx, member)
	if !reflect.DeepEqual(*p, FreeGuestPermissionSet()) {
		t.Fatal("guest changed")
	}
}

func TestRoleAvailabilityEditorRejectsCorruptMaps(t *testing.T) {
	ctx := context.Background()
	for _, raw := range []string{"not json", "null", "[]", " ", `{"x":1}`, `{"contacts":true,"other":null}`} {
		for _, row := range []models.WhatsAppRolePermission{{PagesJSON: raw}, {OperationsJSON: raw}} {
			original := row
			assertRoleUnavailable(t, decodeRolePermissionSet(&row))
			repo := &storingRoleRepo{perm: &row}
			editor := NewWhatsAppRoleService(repo)
			if dto, err := editor.GetRolePermissions(ctx, 1, 9); dto != nil || !errors.Is(err, ErrRolePermissionsUnavailable) {
				t.Fatalf("editor returned defaults for %q", raw)
			}
			if err := editor.UpdateRolePermissions(ctx, 1, 9, &RolePermissionDTO{Pages: defaultExtensionPages()}); !errors.Is(err, ErrRolePermissionsUnavailable) || !reflect.DeepEqual(*repo.perm, original) {
				t.Fatalf("editor overwrote %q", raw)
			}
		}
	}
}
