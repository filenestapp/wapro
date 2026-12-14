package services

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"

	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

type TenantService struct {
	tenantRepo repositories.TenantRepository
}

func NewTenantService(tenantRepo repositories.TenantRepository) *TenantService {
	return &TenantService{
		tenantRepo: tenantRepo,
	}
}

// FindOrCreateTenant 查找或创建租户
func (s *TenantService) FindOrCreateTenant(externalID, name, locale string) (*models.Tenant, error) {
	ctx := context.Background()
	tenant, err := s.tenantRepo.FindByExternalID(ctx, externalID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}

	if tenant != nil {
		// 更新租户信息
		if name != "" && tenant.Name != name {
			tenant.Name = name
		}
		if locale != "" && tenant.Locale != locale {
			tenant.Locale = locale
		}
		return tenant, nil
	}

	// 创建新租户
	code, err := s.generateUniqueCode(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to generate tenant code: %w", err)
	}

	newTenant := &models.Tenant{
		ExternalID:   externalID,
		Code:         code,
		Name:         name,
		Locale:       locale,
		IsActive:     true,
		BillingEmail: "", // 可以后续添加
	}

	if err := s.tenantRepo.Create(ctx, newTenant); err != nil {
		return nil, err
	}

	return newTenant, nil
}

// generateUniqueCode generates a unique tenant code
func (s *TenantService) generateUniqueCode(ctx context.Context) (string, error) {
	maxAttempts := 5
	for i := 0; i < maxAttempts; i++ {
		// Generate random 8-character code
		bytes := make([]byte, 4)
		if _, err := rand.Read(bytes); err != nil {
			return "", err
		}
		code := hex.EncodeToString(bytes)

		// Check if code already exists
		_, err := s.tenantRepo.FindByCode(ctx, code)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return code, nil
		}
		if err != nil {
			return "", err
		}
	}
	return "", fmt.Errorf("failed to generate unique code after %d attempts", maxAttempts)
}

// GetTenantByID 根据ID获取租户
func (s *TenantService) GetTenantByID(tenantID uint) (*models.Tenant, error) {
	return s.tenantRepo.FindByID(context.Background(), tenantID)
}