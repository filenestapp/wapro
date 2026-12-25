package services

import (
	"context"
	"errors"

	"gorm.io/gorm"
)

var (
	// ErrWhatsAppMismatch means that an account is used with a number that it cannot sign in with.
	ErrWhatsAppMismatch = errors.New("the account cannot be used with this WhatsApp number")
	// ErrSeatDisabled means that the seat of the number or of the email address is inactive.
	ErrSeatDisabled = errors.New("the seat is inactive")
)

// SeatConfirmationError answers a binding that would take one more free seat. The person has to
// agree first. Nothing was written.
type SeatConfirmationError struct {
	SeatsUsed int64
	// SeatLimit is nil when no limit applies because the plan could not be read.
	SeatLimit *int
}

func (e *SeatConfirmationError) Error() string { return "a further number needs a confirmation" }

// SeatPolicy says how many WhatsApp seats a workspace may use. Read it before a transaction,
// because billing uses its own connection, and apply it under the seat locks.
type SeatPolicy struct {
	enforced             bool
	verified, unverified int
}

// Limit returns the seat limit for the verification state of the workspace owner. The second
// value is false when no limit applies.
func (p SeatPolicy) Limit(ownerVerified bool) (int, bool) {
	if ownerVerified {
		return p.verified, p.enforced
	}
	return p.unverified, p.enforced
}

// SeatPolicy is the one rule for every way to take a seat: binding and the admin portal.
func (s *AuthService) SeatPolicy(ctx context.Context, tenantID uint) SeatPolicy {
	policy, _ := s.readSeatPolicy(ctx, tenantID)
	return policy
}

// readSeatPolicy also returns why the plan could not be read. The policy then has no limit of a plan.
func (s *AuthService) readSeatPolicy(ctx context.Context, tenantID uint) (SeatPolicy, error) {
	var snapshot *SubscriptionSnapshot
	var err error
	if s.billingService != nil {
		snapshot, err = s.billingService.GetSubscriptionSnapshot(ctx, tenantID)
	}
	if s.RequireVerifiedEmail() {
		return SeatPolicy{enforced: true, verified: verifiedSeatLimit(snapshot), unverified: 1}, err
	}
	if snapshot == nil {
		return SeatPolicy{}, err
	}
	return SeatPolicy{enforced: true, verified: snapshot.SeatLimit, unverified: snapshot.SeatLimit}, err
}

// defaultSeatRoleID returns the default WhatsApp role of the workspace, or nil without one.
func (s *AuthService) defaultSeatRoleID(ctx context.Context, tenantID uint) (*uint, error) {
	if s.roleRepo == nil {
		return nil, nil
	}
	role, err := s.roleRepo.FindDefault(ctx, tenantID)
	if errors.Is(err, gorm.ErrRecordNotFound) || (err == nil && role == nil) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &role.ID, nil
}
