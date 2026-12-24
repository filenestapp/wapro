package models

import "time"

// SeatInvitation invites an email address to a seat of a workspace. The row is deleted when the
// invitation is accepted or withdrawn. An expired one can be sent again.
type SeatInvitation struct {
	BaseModel
	TenantID uint `gorm:"not null;uniqueIndex:idx_seat_invitations_tenant_email,priority:1"`
	// Email is stored normalized.
	Email          string `gorm:"type:varchar(191) COLLATE utf8mb4_bin;not null;uniqueIndex:idx_seat_invitations_tenant_email,priority:2"`
	WhatsAppRoleID *uint
	// HandoverUserID is the inactive seat that the invited person takes over.
	HandoverUserID *uint `gorm:"uniqueIndex"`
	// TokenDigest is the SHA-256 of the token in the link. The token itself is not stored.
	TokenDigest string    `gorm:"type:char(64);not null;uniqueIndex" json:"-"`
	SentAt      time.Time `gorm:"not null"`
	ExpiresAt   time.Time `gorm:"not null"`
}
