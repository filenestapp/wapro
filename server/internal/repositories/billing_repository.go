package repositories

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

type BillingRepository interface {
	ListActivePlans(ctx context.Context) ([]models.Plan, error)
	FindPlanByCode(ctx context.Context, code string) (*models.Plan, error)
	FindPlanByStripePriceID(ctx context.Context, priceID string) (*models.Plan, error)
	UpsertPlan(ctx context.Context, plan *models.Plan) error

	FindSubscriptionByTenantID(ctx context.Context, tenantID uint) (*models.Subscription, error)
	FindSubscriptionByStripeCustomerID(ctx context.Context, customerID string) (*models.Subscription, error)
	FindSubscriptionByStripeSubscriptionID(ctx context.Context, subID string) (*models.Subscription, error)
	UpsertSubscription(ctx context.Context, sub *models.Subscription) error
	// UpdateUnchangedSubscription stores a subscription only when nobody else has stored it since it was
	// read. It tells whether it was stored.
	UpdateUnchangedSubscription(ctx context.Context, sub *models.Subscription) (bool, error)
	UpdateTenantStripeCustomerID(ctx context.Context, tenantID uint, customerID string) error

	GetUsagePeriod(ctx context.Context, tenantID uint, periodKey string) (*models.UsagePeriod, error)
	TryConsumeAICredits(ctx context.Context, tenantID uint, userID uint, periodKey, feature string, amount, limit int) (int, bool, error)

	RecordBillingEventIfNew(ctx context.Context, eventID, eventType string) (bool, error)
}

type gormBillingRepository struct {
	db *gorm.DB
}

func NewBillingRepository(db *gorm.DB) BillingRepository {
	return &gormBillingRepository{db: db}
}

func (r *gormBillingRepository) ListActivePlans(ctx context.Context) ([]models.Plan, error) {
	var plans []models.Plan
	if err := r.db.WithContext(ctx).Where("is_active = ?", true).Order("price_monthly_cents ASC, id ASC").Find(&plans).Error; err != nil {
		return nil, err
	}
	return plans, nil
}

func (r *gormBillingRepository) FindPlanByCode(ctx context.Context, code string) (*models.Plan, error) {
	var plan models.Plan
	if err := r.db.WithContext(ctx).Where("code = ?", code).First(&plan).Error; err != nil {
		return nil, err
	}
	return &plan, nil
}

func (r *gormBillingRepository) FindPlanByStripePriceID(ctx context.Context, priceID string) (*models.Plan, error) {
	var plan models.Plan
	if err := r.db.WithContext(ctx).Where("stripe_price_id_monthly = ? OR stripe_price_id_yearly = ?", priceID, priceID).First(&plan).Error; err != nil {
		return nil, err
	}
	return &plan, nil
}

func (r *gormBillingRepository) UpsertPlan(ctx context.Context, plan *models.Plan) error {
	var existing models.Plan
	err := r.db.WithContext(ctx).Where("code = ?", plan.Code).First(&existing).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return r.db.WithContext(ctx).Create(plan).Error
	}
	if err != nil {
		return err
	}
	plan.ID = existing.ID
	plan.CreatedAt = existing.CreatedAt
	if plan.StripePriceIDMonthly == "" {
		plan.StripePriceIDMonthly = existing.StripePriceIDMonthly
	}
	if plan.StripePriceIDYearly == "" {
		plan.StripePriceIDYearly = existing.StripePriceIDYearly
	}
	return r.db.WithContext(ctx).Save(plan).Error
}

func (r *gormBillingRepository) FindSubscriptionByTenantID(ctx context.Context, tenantID uint) (*models.Subscription, error) {
	var sub models.Subscription
	if err := r.db.WithContext(ctx).Preload("Plan").Where("tenant_id = ?", tenantID).First(&sub).Error; err != nil {
		return nil, err
	}
	return &sub, nil
}

func (r *gormBillingRepository) FindSubscriptionByStripeCustomerID(ctx context.Context, customerID string) (*models.Subscription, error) {
	var sub models.Subscription
	if err := r.db.WithContext(ctx).Preload("Plan").Where("stripe_customer_id = ?", customerID).First(&sub).Error; err != nil {
		return nil, err
	}
	return &sub, nil
}

func (r *gormBillingRepository) FindSubscriptionByStripeSubscriptionID(ctx context.Context, subID string) (*models.Subscription, error) {
	var sub models.Subscription
	if err := r.db.WithContext(ctx).Preload("Plan").Where("stripe_subscription_id = ?", subID).First(&sub).Error; err != nil {
		return nil, err
	}
	return &sub, nil
}

func (r *gormBillingRepository) UpsertSubscription(ctx context.Context, sub *models.Subscription) error {
	var existing models.Subscription
	err := r.db.WithContext(ctx).Where("tenant_id = ?", sub.TenantID).First(&existing).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return r.db.WithContext(ctx).Create(sub).Error
	}
	if err != nil {
		return err
	}
	sub.ID = existing.ID
	sub.CreatedAt = existing.CreatedAt
	return r.db.WithContext(ctx).Save(sub).Error
}

func (r *gormBillingRepository) UpdateUnchangedSubscription(ctx context.Context, sub *models.Subscription) (bool, error) {
	readAt := sub.UpdatedAt
	updated := *sub
	result := r.db.WithContext(ctx).Model(&models.Subscription{}).
		Where("id = ? AND updated_at = ?", sub.ID, readAt).
		Select("*").Omit("ID", "CreatedAt", clause.Associations).
		Updates(&updated)
	return result.RowsAffected > 0, result.Error
}

func (r *gormBillingRepository) UpdateTenantStripeCustomerID(ctx context.Context, tenantID uint, customerID string) error {
	return r.db.WithContext(ctx).
		Model(&models.Tenant{}).
		Where("id = ?", tenantID).
		Update("stripe_customer_id", customerID).Error
}

func (r *gormBillingRepository) GetUsagePeriod(ctx context.Context, tenantID uint, periodKey string) (*models.UsagePeriod, error) {
	var period models.UsagePeriod
	err := r.db.WithContext(ctx).Where("tenant_id = ? AND period_key = ?", tenantID, periodKey).First(&period).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return &models.UsagePeriod{
			TenantID:  tenantID,
			PeriodKey: periodKey,
		}, nil
	}
	if err != nil {
		return nil, err
	}
	return &period, nil
}

func (r *gormBillingRepository) TryConsumeAICredits(ctx context.Context, tenantID uint, userID uint, periodKey, feature string, amount, limit int) (int, bool, error) {
	if amount <= 0 {
		period, err := r.GetUsagePeriod(ctx, tenantID, periodKey)
		if err != nil {
			return 0, false, err
		}
		return period.AICreditsUsed, true, nil
	}

	var usedAfter int
	var allowed bool

	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Ensure period row exists
		period := models.UsagePeriod{
			TenantID:  tenantID,
			PeriodKey: periodKey,
		}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&period).Error; err != nil {
			return err
		}

		res := tx.Model(&models.UsagePeriod{}).
			Where("tenant_id = ? AND period_key = ? AND ai_credits_used + ? <= ?", tenantID, periodKey, amount, limit).
			Update("ai_credits_used", gorm.Expr("ai_credits_used + ?", amount))
		if res.Error != nil {
			return res.Error
		}

		var current models.UsagePeriod
		if err := tx.Where("tenant_id = ? AND period_key = ?", tenantID, periodKey).First(&current).Error; err != nil {
			return err
		}
		usedAfter = current.AICreditsUsed

		if res.RowsAffected == 0 {
			allowed = false
			return nil
		}

		allowed = true
		ledger := &models.UsageLedger{
			TenantID:  tenantID,
			UserID:    userID,
			PeriodKey: periodKey,
			Metric:    "ai_credits",
			Feature:   feature,
			Amount:    int64(amount),
		}
		return tx.Create(ledger).Error
	})
	if err != nil {
		return 0, false, err
	}
	return usedAfter, allowed, nil
}

func (r *gormBillingRepository) RecordBillingEventIfNew(ctx context.Context, eventID, eventType string) (bool, error) {
	var existing models.BillingEvent
	err := r.db.WithContext(ctx).Where("stripe_event_id = ?", eventID).First(&existing).Error
	if err == nil {
		return false, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return false, err
	}

	event := &models.BillingEvent{
		StripeEventID: eventID,
		EventType:     eventType,
		Status:        "processed",
		ProcessedAt:   time.Now().UTC(),
	}
	if err := r.db.WithContext(ctx).Create(event).Error; err != nil {
		return false, err
	}
	return true, nil
}
