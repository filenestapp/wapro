package services

import (
	"context"
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type authTestUserRepo struct {
	user *models.User
}

func (r *authTestUserRepo) FindByExternalID(ctx context.Context, externalID string) (*models.User, error) {
	return r.user, nil
}

func (r *authTestUserRepo) FindByExternalIDAndTenant(ctx context.Context, externalID string, tenantID uint) (*models.User, error) {
	return r.user, nil
}

func (r *authTestUserRepo) FindByID(ctx context.Context, id uint) (*models.User, error) {
	return r.user, nil
}

func (r *authTestUserRepo) Create(ctx context.Context, user *models.User) error {
	r.user = user
	return nil
}

func (r *authTestUserRepo) Update(ctx context.Context, user *models.User) error {
	r.user = user
	return nil
}

func (r *authTestUserRepo) FindByEmail(ctx context.Context, email string) (*models.User, error) {
	return r.user, nil
}

func (r *authTestUserRepo) ListByTenant(ctx context.Context, tenantID uint) ([]*models.User, error) {
	return []*models.User{r.user}, nil
}

func (r *authTestUserRepo) CountBoundWhatsAppSeatsByTenant(ctx context.Context, tenantID uint) (int64, error) {
	return 1, nil
}

type authTestRoleRepo struct{}

func (r *authTestRoleRepo) FindByID(ctx context.Context, tenantID, roleID uint) (*models.WhatsAppRole, error) {
	return nil, nil
}

func (r *authTestRoleRepo) FindAll(ctx context.Context, tenantID uint) ([]models.WhatsAppRole, error) {
	return nil, nil
}

func (r *authTestRoleRepo) FindByName(ctx context.Context, tenantID uint, name string) (*models.WhatsAppRole, error) {
	return nil, nil
}

func (r *authTestRoleRepo) FindDefault(ctx context.Context, tenantID uint) (*models.WhatsAppRole, error) {
	return nil, nil
}

func (r *authTestRoleRepo) Create(ctx context.Context, role *models.WhatsAppRole) error {
	return nil
}

func (r *authTestRoleRepo) Update(ctx context.Context, role *models.WhatsAppRole) error {
	return nil
}

func (r *authTestRoleRepo) Delete(ctx context.Context, tenantID, roleID uint) error {
	return nil
}

func (r *authTestRoleRepo) GetRolePermission(ctx context.Context, roleID uint) (*models.WhatsAppRolePermission, error) {
	return nil, nil
}

func (r *authTestRoleRepo) UpsertRolePermission(ctx context.Context, perm *models.WhatsAppRolePermission) error {
	return nil
}

func (r *authTestRoleRepo) GetRoleActions(ctx context.Context, roleID uint) ([]models.WhatsAppRoleAction, error) {
	return nil, nil
}

func (r *authTestRoleRepo) UpsertRoleActions(ctx context.Context, roleID uint, actionIDs []uint, checked []int) error {
	return nil
}

func (r *authTestRoleRepo) DeleteRoleActions(ctx context.Context, roleID uint) error {
	return nil
}

func TestPermissionsForUserWithoutWhatsAppRoleIgnoresLegacyPermissions(t *testing.T) {
	auth := NewAuthService(
		&authTestUserRepo{
			user: &models.User{
				BaseModel:   models.BaseModel{ID: 10},
				Role:        "user",
				Status:      "active",
				Permissions: `{"analytics":false,"users":false}`,
			},
		},
		nil,
		&authTestRoleRepo{},
		"test-secret",
		0,
		0,
		0,
	)

	permissions, err := auth.PermissionsForUser(context.Background(), 10)
	if err != nil {
		t.Fatalf("PermissionsForUser returned error: %v", err)
	}

	if !permissions.Pages["dashboard"] {
		t.Fatal("expected dashboard to remain allowed when no WhatsApp role is configured")
	}
	if !permissions.Pages["stats-history"] {
		t.Fatal("expected stats-history to remain allowed when no WhatsApp role is configured")
	}
	if !permissions.Pages["message-stats"] {
		t.Fatal("expected message-stats to remain allowed when no WhatsApp role is configured")
	}
	if allowed, exists := permissions.Pages["users"]; exists && !allowed {
		t.Fatal("expected legacy users permission not to leak into extension pages")
	}
}
