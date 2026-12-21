package services

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// A workspace's verification state is that of its account: the lowest-id user for which
// models.IsAccountOwner holds (normally the user that registered the workspace with email +
// password or Google). Every other user and the workspace's admin-portal admins inherit it
// (issue #64).

var (
	// ErrEmailVerificationRequired: the workspace's account email is not verified and the server
	// enforces verification (AUTH_REQUIRE_VERIFIED_EMAIL=true).
	ErrEmailVerificationRequired = errors.New("email verification required")
	// ErrNoAccountEmail: the workspace has no account with an email (a legacy WhatsApp-only
	// workspace), so there is nothing to verify.
	ErrNoAccountEmail        = errors.New("workspace has no account email")
	ErrAccountMailboxInvalid = errors.New("stored account email requires manual recovery")
)

// AccountEmailStatus describes the verification state of a workspace's account email.
type AccountEmailStatus struct {
	// EmailHint is the account email with most of the local part hidden; a seat's user sees
	// where the code goes without learning the full address.
	EmailHint     string `json:"emailHint"`
	EmailVerified bool   `json:"emailVerified"`
	// VerificationRequired reports whether the server currently enforces verification.
	VerificationRequired bool `json:"verificationRequired"`
}

// SetRequireVerifiedEmail turns enforcement of verified account emails on or off.
func (s *AuthService) SetRequireVerifiedEmail(required bool) {
	s.requireVerifiedEmail = required
}

// RequireVerifiedEmail reports whether unverified workspaces are refused gated features.
func (s *AuthService) RequireVerifiedEmail() bool {
	return s != nil && s.requireVerifiedEmail
}

// TenantEmailVerified reports whether the workspace's account email is verified. A workspace
// without an account email (or tenant 0) is not verified.
func (s *AuthService) TenantEmailVerified(ctx context.Context, tenantID uint) (bool, error) {
	if tenantID == 0 || s.identityRepo == nil {
		return false, nil
	}
	owner, err := s.identityRepo.FindAccountOwner(ctx, tenantID)
	if err != nil || owner == nil {
		return false, err
	}
	return owner.EmailVerified, nil
}

// AccountEmailStatus returns the verification state of the workspace's account email.
func (s *AuthService) AccountEmailStatus(ctx context.Context, tenantID uint) (*AccountEmailStatus, error) {
	owner, err := s.accountOwner(ctx, tenantID)
	if err != nil {
		return nil, err
	}
	return s.statusFor(owner), nil
}

// SendAccountVerificationCode emails a verify_email code to the workspace's account email. An
// already verified account gets its status back and no email.
func (s *AuthService) SendAccountVerificationCode(ctx context.Context, tenantID uint, locale string) (*AccountEmailStatus, error) {
	owner, err := s.accountOwner(ctx, tenantID)
	if err != nil {
		return nil, err
	}
	if owner.EmailVerified {
		return s.statusFor(owner), nil
	}
	if s.emailCodes == nil {
		return nil, ErrEmailCodeUnavailable
	}
	email, err := normalizeAttachEmail(owner.Email)
	if err != nil {
		return nil, ErrAccountMailboxInvalid
	}
	if err := s.emailCodes.issueAccount(ctx, accountCodeKey(tenantID, owner.ID, email), email, locale, repositories.AccountCodeScope{TenantID: tenantID, OwnerID: owner.ID, OwnerEmail: email}, nil); err != nil {
		return nil, err
	}
	return s.statusFor(owner), nil
}

// accountCodeKey scopes a verify_email code to one workspace, one account and one address, so
// that the code, its cooldown and its attempts are not shared with the public register and
// reset codes of the same mailbox or with another account using it; a change of account or
// address since the code was sent makes it unusable.
func accountCodeKey(tenantID, ownerID uint, email string) string {
	sum := sha256.Sum256([]byte(NormalizeEmail(email)))
	return AccountCodeKeyPrefix(tenantID, ownerID) + hex.EncodeToString(sum[:16])
}

// AccountCodeKeyPrefix is the start of every verify_email code key of one account, used to
// revoke its codes when the account's address changes.
func AccountCodeKeyPrefix(tenantID, ownerID uint) string {
	return fmt.Sprintf("acct:%d:%d:", tenantID, ownerID)
}

// VerifyAccountEmail checks a verify_email code for the workspace's account email and marks it
// verified. Verifying an already verified account succeeds without using the code.
func (s *AuthService) VerifyAccountEmail(ctx context.Context, tenantID uint, code string) (*AccountEmailStatus, error) {
	owner, err := s.accountOwner(ctx, tenantID)
	if err != nil {
		return nil, err
	}
	if owner.EmailVerified {
		return s.statusFor(owner), nil
	}
	if s.emailCodes == nil {
		return nil, ErrEmailCodeUnavailable
	}
	if _, err := normalizeAttachEmail(owner.Email); err != nil {
		return nil, ErrAccountMailboxInvalid
	}
	key := accountCodeKey(tenantID, owner.ID, owner.Email)
	ref, err := s.emailCodes.Check(ctx, key, models.EmailCodePurposeVerifyEmail, code)
	if err == nil {
		err = s.identityRepo.MarkAccountEmailVerified(ctx, ref, tenantID, owner.ID, owner.Email)
		if errors.Is(err, repositories.ErrCodeNotConsumable) || errors.Is(err, repositories.ErrLinkIdentityChanged) {
			// The code was used or replaced, or the account's email changed, since the check.
			err = ErrInvalidCode
		}
	}
	if err != nil {
		if errors.Is(err, ErrInvalidCode) {
			// A concurrent confirmation of the same account and address may have used the code.
			if current, lookupErr := s.identityRepo.FindAccountOwner(ctx, tenantID); lookupErr == nil && current != nil &&
				current.ID == owner.ID && sameAccountEmail(current.Email, owner.Email) && current.EmailVerified {
				return s.statusFor(current), nil
			}
		}
		return nil, mailboxCodeError(err)
	}
	owner.EmailVerified = true
	return s.statusFor(owner), nil
}

func sameAccountEmail(a, b string) bool {
	return NormalizeEmail(a) == NormalizeEmail(b)
}

func (s *AuthService) accountOwner(ctx context.Context, tenantID uint) (*models.User, error) {
	if tenantID == 0 {
		return nil, ErrNoAccountEmail
	}
	if s.identityRepo == nil {
		return nil, ErrEmailCodeUnavailable
	}
	owner, err := s.identityRepo.FindAccountOwner(ctx, tenantID)
	if err != nil {
		return nil, err
	}
	if owner == nil {
		return nil, ErrNoAccountEmail
	}
	return owner, nil
}

func (s *AuthService) statusFor(owner *models.User) *AccountEmailStatus {
	return &AccountEmailStatus{
		EmailHint:            MaskEmail(owner.Email),
		EmailVerified:        owner.EmailVerified,
		VerificationRequired: s.RequireVerifiedEmail(),
	}
}

// MaskEmail keeps the domain and, when the local part has more than one character, its first
// character: "t***@example.com", "***@example.com" for "a@example.com".
func MaskEmail(email string) string {
	email = strings.TrimSpace(email)
	at := strings.LastIndex(email, "@")
	if at <= 0 {
		return "***"
	}
	local := email[:at]
	if utf8.RuneCountInString(local) < 2 {
		return "***" + email[at:]
	}
	first, _ := utf8.DecodeRuneInString(local)
	return string(first) + "***" + email[at:]
}
