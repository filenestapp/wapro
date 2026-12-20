package services

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/mail"
	"strings"

	"github.com/go-playground/validator/v10"
	"github.com/google/uuid"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
)

// Issue #72: a workspace without an account email (a legacy WhatsApp-only workspace) binds one
// and verifies it with a code sent to that address. Confirming creates the workspace's account
// owner (role "owner", the address, verified), so the workspace counts as verified from then on.

var (
	// ErrAccountEmailExists: the workspace already has an account email; verify that one instead.
	ErrAccountEmailExists = errors.New("workspace already has an account email")
	// ErrAttachRequiresAdmin: only a workspace admin may bind the account email.
	ErrAttachRequiresAdmin = errors.New("only a workspace admin can add the account email")
	// ErrAttachEmailInUse: another account or admin already uses the address.
	ErrAttachEmailInUse = errors.New("email already used by another account")
	// ErrInvalidEmail: the address is not a valid email address.
	ErrInvalidEmail = errors.New("invalid email address")
)

// AttachPrincipal says who is binding the account email.
type AttachPrincipal struct {
	TenantID uint
	// UserID is the extension user making the request (0 for the Admin Portal).
	UserID uint
	// AdminUserID is the Admin Portal admin making the request (0 for the extension). When that
	// admin has no email yet it gets the bound address, so a password reset recovers it.
	AdminUserID uint
}

func attachCodeKey(tenantID uint, email string) string {
	sum := sha256.Sum256([]byte(NormalizeEmail(email)))
	return fmt.Sprintf("attach:%d:%s", tenantID, hex.EncodeToString(sum[:16]))
}

var attachEmailValidator = validator.New()

// normalizeAttachEmail accepts a plain address that the sign-in, reset and registration requests
// also accept (their `binding:"email"` rule), with a dot in the domain.
func normalizeAttachEmail(raw string) (string, error) {
	email := NormalizeEmail(raw)
	if err := validateEmailLength(email); err != nil {
		return "", err
	}
	if email == "" || attachEmailValidator.Var(email, "required,email") != nil {
		return "", ErrInvalidEmail
	}
	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Address != email || addr.Name != "" || !strings.Contains(email[strings.LastIndex(email, "@")+1:], ".") {
		return "", ErrInvalidEmail
	}
	return email, nil
}

// authorizeAttach checks who may bind for the workspace, before anything about its account email
// is revealed. The repository checks again under the workspace's locks.
func (s *AuthService) authorizeAttach(ctx context.Context, p AttachPrincipal) error {
	if p.TenantID == 0 {
		return ErrNoAccountEmail
	}
	if s.identityRepo == nil {
		return ErrEmailCodeUnavailable
	}
	if p.AdminUserID != 0 {
		allowed, err := s.identityRepo.AttachAdminAllowed(ctx, p.AdminUserID, p.TenantID)
		if err != nil {
			return err
		}
		if !allowed {
			return ErrAttachRequiresAdmin
		}
		return nil
	}
	if p.UserID == 0 {
		return ErrAttachRequiresAdmin
	}
	user, err := s.userRepo.FindByID(ctx, p.UserID)
	if errors.Is(err, gorm.ErrRecordNotFound) || (err == nil && (user == nil || user.TenantID != p.TenantID)) {
		return ErrAttachRequiresAdmin
	}
	if err != nil {
		return err
	}
	users, err := s.userRepo.ListByTenant(ctx, p.TenantID)
	if err != nil {
		return err
	}
	if !repositories.AttachUserAllowed(user, users) {
		return ErrAttachRequiresAdmin
	}
	return nil
}

// attachEmailInUse: the address belongs to a user, or to an admin identity other than the
// binding admin (who may bind its own address), compared by database collation as the
// transaction compares it.
func (s *AuthService) attachEmailInUse(ctx context.Context, p AttachPrincipal, email string) (bool, error) {
	return s.identityRepo.AttachEmailTaken(ctx, email, p.AdminUserID)
}

// SendAttachEmailCode emails a code to the address the workspace wants as its account email.
func (s *AuthService) SendAttachEmailCode(ctx context.Context, p AttachPrincipal, rawEmail, locale string) error {
	email, err := normalizeAttachEmail(rawEmail)
	if err != nil {
		return err
	}
	if err := s.authorizeAttach(ctx, p); err != nil {
		return err
	}
	owner, err := s.identityRepo.FindAccountOwner(ctx, p.TenantID)
	if err != nil {
		return err
	}
	if owner != nil {
		return ErrAccountEmailExists
	}
	if s.emailCodes == nil {
		return ErrEmailCodeUnavailable
	}
	// Telling an address in use apart is deliberate (contract §4.1 item 10): the binder must pick
	// another address. Only workspace admins (or a workspace's only user) can ask, rate-limited.
	if inUse, err := s.attachEmailInUse(ctx, p, email); err != nil {
		return err
	} else if inUse {
		return ErrAttachEmailInUse
	}
	return s.emailCodes.issueAccount(ctx, attachCodeKey(p.TenantID, email), email, locale, repositories.AccountCodeScope{TenantID: p.TenantID}, nil)
}

// AttachAccountEmail checks the code and makes the address the workspace's verified account
// email. A confirmation that loses a race with a concurrent one for the same address and a valid
// code returns the verified status; anything else about an existing owner is ACCOUNT_EMAIL_EXISTS.
func (s *AuthService) AttachAccountEmail(ctx context.Context, p AttachPrincipal, rawEmail, code string) (*AccountEmailStatus, error) {
	email, err := normalizeAttachEmail(rawEmail)
	if err != nil {
		return nil, err
	}
	if err := s.authorizeAttach(ctx, p); err != nil {
		return nil, err
	}
	owner, err := s.identityRepo.FindAccountOwner(ctx, p.TenantID)
	if err != nil {
		return nil, err
	}
	if owner != nil {
		return nil, ErrAccountEmailExists
	}
	if s.emailCodes == nil {
		return nil, ErrEmailCodeUnavailable
	}
	// The code first: nothing below is answered without proof of the mailbox.
	ref, err := s.emailCodes.Check(ctx, attachCodeKey(p.TenantID, email), models.EmailCodePurposeVerifyEmail, code)
	if err != nil {
		// A concurrent confirmation may have consumed the code and bound the workspace: answer
		// that, without saying whether it was this address (clients then reload the status).
		if owner, ferr := s.identityRepo.FindAccountOwner(ctx, p.TenantID); ferr == nil && owner != nil {
			return nil, ErrAccountEmailExists
		}
		return nil, err
	}
	// boundMeanwhile: a concurrent confirmation of this address committed first.
	boundMeanwhile := func() *AccountEmailStatus {
		owner, ferr := s.identityRepo.FindAccountOwner(ctx, p.TenantID)
		if ferr == nil && owner != nil && NormalizeEmail(owner.Email) == email && owner.EmailVerified {
			return s.statusFor(owner)
		}
		return nil
	}
	if inUse, err := s.attachEmailInUse(ctx, p, email); err != nil {
		return nil, err
	} else if inUse {
		if status := boundMeanwhile(); status != nil {
			return status, nil
		}
		return nil, ErrAttachEmailInUse
	}
	tenant, err := s.tenantRepo.FindByID(ctx, p.TenantID)
	if err != nil {
		return nil, err
	}
	locale := "en"
	if tenant != nil && strings.TrimSpace(tenant.Locale) != "" {
		locale = tenant.Locale
	}
	newOwner := &models.User{
		TenantID:      p.TenantID,
		ExternalID:    "acct:" + uuid.NewString(),
		Email:         email,
		EmailVerified: true,
		Role:          "owner",
		DisplayName:   strings.Split(email, "@")[0],
		Locale:        locale,
		Status:        "active",
	}
	err = s.identityRepo.AttachAccountOwner(ctx, ref, newOwner, repositories.AttachBinder{UserID: p.UserID, AdminUserID: p.AdminUserID})
	if err == nil {
		return s.statusFor(newOwner), nil
	}
	if errors.Is(err, repositories.ErrAttachNotAllowed) {
		return nil, ErrAttachRequiresAdmin
	}
	if errors.Is(err, repositories.ErrCodeNotConsumable) || errors.Is(err, repositories.ErrAccountOwnerExists) ||
		errors.Is(err, repositories.ErrEmailInUse) {
		if status := boundMeanwhile(); status != nil {
			return status, nil
		}
	}
	switch {
	case errors.Is(err, repositories.ErrCodeNotConsumable):
		return nil, ErrInvalidCode
	case errors.Is(err, repositories.ErrAccountOwnerExists):
		return nil, ErrAccountEmailExists
	case errors.Is(err, repositories.ErrEmailInUse):
		return nil, ErrAttachEmailInUse
	}
	return nil, err
}
