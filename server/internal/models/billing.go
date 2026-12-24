package models

import "time"

// Plan defines a commercial subscription tier and its default resource quotas.
type Plan struct {
	BaseModel
	Code                 string `gorm:"size:64;uniqueIndex;not null" json:"code"`
	Name                 string `gorm:"size:128;not null" json:"name"`
	Description          string `gorm:"type:text" json:"description"`
	Currency             string `gorm:"size:16;not null;default:'usd'" json:"currency"`
	PriceMonthlyCents    int64  `gorm:"not null;default:0" json:"priceMonthlyCents"`
	PriceYearlyCents     int64  `gorm:"not null;default:0" json:"priceYearlyCents"`
	StripePriceIDMonthly string `gorm:"size:191;index" json:"stripePriceIdMonthly,omitempty"`
	StripePriceIDYearly  string `gorm:"size:191;index" json:"stripePriceIdYearly,omitempty"`
	SeatLimit            int    `gorm:"not null;default:1" json:"seatLimit"`
	AICreditsMonthly     int    `gorm:"not null;default:50" json:"aiCreditsMonthly"`
	StorageLimitMB       int    `gorm:"not null;default:100" json:"storageLimitMb"`
	EntitlementsJSON     string `gorm:"type:text" json:"entitlementsJson,omitempty"`
	IsActive             bool   `gorm:"not null;default:true" json:"isActive"`
}

// Subscription stores a tenant's commercial billing status and effective limits.
type Subscription struct {
	BaseModel
	TenantID             uint       `gorm:"uniqueIndex;not null" json:"tenantId"`
	PlanID               uint       `gorm:"index" json:"planId"`
	PlanCode             string     `gorm:"size:64;not null;default:'free'" json:"planCode"`
	StripeCustomerID     string     `gorm:"size:191;index" json:"stripeCustomerId,omitempty"`
	StripeSubscriptionID string     `gorm:"size:191;index" json:"stripeSubscriptionId,omitempty"`
	Status               string     `gorm:"size:32;not null;default:'free'" json:"status"`
	BillingInterval      string     `gorm:"size:16;not null;default:'month'" json:"billingInterval"`
	SeatLimit            int        `gorm:"not null;default:1" json:"seatLimit"`
	AICreditsLimit       int        `gorm:"not null;default:50" json:"aiCreditsLimit"`
	StorageLimitMB       int        `gorm:"not null;default:100" json:"storageLimitMb"`
	CurrentPeriodStart   *time.Time `json:"currentPeriodStart,omitempty"`
	CurrentPeriodEnd     *time.Time `json:"currentPeriodEnd,omitempty"`
	TrialEndsAt          *time.Time `json:"trialEndsAt,omitempty"`
	CancelAtPeriodEnd    bool       `gorm:"not null;default:false" json:"cancelAtPeriodEnd"`
	// HasOpenInvoice: the newest Stripe invoice waits for its payment, for example for more seats.
	HasOpenInvoice bool `gorm:"not null;default:false" json:"hasOpenInvoice"`

	Plan *Plan `gorm:"foreignKey:PlanID" json:"plan,omitempty"`
}

// UsagePeriod aggregates per-tenant metered usage for a monthly billing window (YYYY-MM).
type UsagePeriod struct {
	BaseModel
	TenantID         uint   `gorm:"uniqueIndex:idx_usage_period_tenant_key;not null" json:"tenantId"`
	PeriodKey        string `gorm:"size:16;uniqueIndex:idx_usage_period_tenant_key;not null" json:"periodKey"`
	AICreditsUsed    int    `gorm:"not null;default:0" json:"aiCreditsUsed"`
	StorageBytesUsed int64  `gorm:"not null;default:0" json:"storageBytesUsed"`
}

// UsageLedger records individual metered usage events for auditing and billing.
type UsageLedger struct {
	BaseModel
	TenantID  uint   `gorm:"index;not null" json:"tenantId"`
	UserID    uint   `gorm:"index" json:"userId"`
	PeriodKey string `gorm:"size:16;index;not null" json:"periodKey"`
	Metric    string `gorm:"size:32;not null" json:"metric"`
	Feature   string `gorm:"size:64;not null" json:"feature"`
	Amount    int64  `gorm:"not null" json:"amount"`
	Metadata  string `gorm:"type:text" json:"metadata,omitempty"`
}

// BillingEvent ensures idempotent processing of Stripe webhooks.
type BillingEvent struct {
	BaseModel
	StripeEventID string    `gorm:"size:191;uniqueIndex;not null" json:"stripeEventId"`
	EventType     string    `gorm:"size:128;not null" json:"eventType"`
	Status        string    `gorm:"size:32;not null;default:'processed'" json:"status"`
	ProcessedAt   time.Time `gorm:"not null" json:"processedAt"`
}
