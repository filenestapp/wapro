package models

import "time"

// One bounded rolling window per normalized recipient across all workspaces, and a separate one for
// its public registration and reset codes.
// No plaintext mailbox, code, or active credential is stored in this table.
type AccountEmailBudget struct {
	MailboxKey string    `gorm:"type:char(64);primaryKey"`
	SentAt     string    `gorm:"type:json;not null"`
	UpdatedAt  time.Time `gorm:"index"`
}

// AccountEmailChange is written in the transaction that changes sign-in authority.
type AccountEmailChange struct {
	ID            uint      `gorm:"primaryKey"`
	TenantID      uint      `gorm:"not null;index"`
	OwnerID       uint      `gorm:"not null"`
	AdminID       uint      `gorm:"not null"`
	Recovery      bool      `gorm:"not null"`
	CaseReference string    `gorm:"size:96;not null"`
	CreatedAt     time.Time `gorm:"not null"`
}

// One private link per workspace. Only its digest is stored.
type AccountEmailRecovery struct {
	TenantID      uint      `gorm:"primaryKey;autoIncrement:false"`
	TokenDigest   string    `gorm:"type:char(64);uniqueIndex;not null" json:"-"`
	AdminID       uint      `gorm:"not null"`
	CaseReference string    `gorm:"size:96;not null"`
	Issuance      string    `gorm:"size:64;not null" json:"-"`
	ExpiresAt     time.Time `gorm:"not null"`
}
