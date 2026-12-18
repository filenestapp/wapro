package models

import "time"

// Email verification code purposes.
const (
	EmailCodePurposeRegister      = "register"
	EmailCodePurposeResetPassword = "reset_password"
	// EmailCodePurposeVerifyEmail proves an existing account's email; it is only issued to a
	// signed-in account (never through the public send-code endpoint).
	EmailCodePurposeVerifyEmail = "verify_email"
)

// EmailVerificationCode stores the latest one-time code issued for an email and purpose.
// Only a keyed hash of the code is stored.
type EmailVerificationCode struct {
	BaseModel
	// Email is stored normalized (lower-case) with a binary collation so that accent- or
	// case-equivalent addresses never share cooldown or attempt state.
	Email    string `gorm:"type:varchar(191) COLLATE utf8mb4_bin;not null;uniqueIndex:idx_email_codes_email_purpose,priority:1" json:"email"`
	Purpose  string `gorm:"size:32;not null;uniqueIndex:idx_email_codes_email_purpose,priority:2" json:"purpose"`
	CodeHash string `gorm:"size:128;not null" json:"-"`
	// Issuance is a random nonce regenerated on every issue; conditional writes match on it so a
	// stale read can never affect a replacement code, even one with the same digits.
	Issuance   string     `gorm:"size:64;not null" json:"-"`
	ExpiresAt  time.Time  `gorm:"not null" json:"expiresAt"`
	Attempts   int        `gorm:"not null;default:0" json:"attempts"`
	LastSentAt time.Time  `gorm:"not null" json:"lastSentAt"`
	ConsumedAt *time.Time `json:"consumedAt,omitempty"`
}

// TableName pins the table name used by the SQL migration.
func (EmailVerificationCode) TableName() string {
	return "email_verification_codes"
}
